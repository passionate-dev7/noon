// One full short round, played from the browser by five throwaway testnet accounts.
import { Keypair } from '@stellar/stellar-sdk';
import * as a from './auction.ts';
import { balance, buyWithXlm, friendbot, keypairSigner, sellBack, trust, type Signer } from './chain.ts';
import { UNIT, toDecimal } from './depth.ts';
import { UserError, errorCode } from './errors.ts';
import { money, percent, price } from './format.ts';
import { paid } from './book.ts';
import { bondFor, sealHash, type Hidden } from './seal.ts';

export type Line = { text: string; hash?: string };
export type Log = (line: Line) => void;
export type Outcome = { sold: bigint; got: bigint; price: bigint; bondLost: bigint; hash: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (unix: number) => sleep(Math.max(0, unix * 1000 - Date.now()));
const min = (x: bigint, y: bigint) => (x < y ? x : y);

// euros: what the player buys with dollars; sealed: the size of the order it seals, which needs a bond
export const PLAYERS = [
  { name: 'Treasurer', base: '1000', euros: null, sealed: 1000n },
  { name: 'Importer', base: null, euros: 300n, sealed: null },
  { name: 'Maker A', base: '700', euros: 700n, sealed: null },
  { name: 'Maker B', base: '400', euros: 400n, sealed: null },
  { name: 'Walker', base: null, euros: 20n, sealed: 20n },
] as const;
// The price window doubles after every three rounds that trade under 1,000 euros, and the bond with it.
// One trade of that size brings it back, so a visitor who finds it wide makes that trade first.
const RESET = 1000n;

/** Asks the contract to run a call that must fail, and reports which error it answers. */
async function refused(label: string, call: () => Promise<unknown>, expect: number) {
  try {
    await call();
  } catch (err) {
    if (errorCode(err) !== expect) throw err;
    return label;
  }
  throw new UserError(`The contract accepted a call it should refuse: ${label}.`);
}

export async function playRound(id: string, log: Log): Promise<Outcome> {
  const config = await a.config(id);
  if (config.reveal_secs === 0n) throw new UserError('This auction has no reveal window, so it takes no sealed orders.');
  const { base, quote } = await a.assets(config);
  const { reference, tick_bps } = await a.market(id);
  // the round is sealed with the normal window; twice that leaves room if the reference moves
  const bondTick = config.tick_bps * 2;
  // each buyer gets 2% over the reference, enough for its limit on any tick size
  const dollars = (euros: bigint) => ((euros * reference * 102n) / (100n * a.SCALE) + 1n) * UNIT;
  const players: Signer[] = PLAYERS.map((p) => keypairSigner(Keypair.random().secret(), p.name));
  const [treasurer, importer, makerA, makerB, walker] = players;

  log({ text: 'Creating five testnet accounts and buying their test money. About half a minute.' });
  await Promise.all(
    players.map(async (s, i) => {
      const p = PLAYERS[i];
      await friendbot(s.address);
      await trust(s, [base, quote]);
      const usdc = (p.euros ? dollars(p.euros) : 0n) + (p.sealed ? bondFor(reference, bondTick, p.sealed * UNIT) : 0n);
      const sent = await buyWithXlm(s, [
        ...(p.base ? [{ asset: base, amount: p.base }] : []),
        ...(usdc ? [{ asset: quote, amount: toDecimal(usdc) }] : []),
      ]);
      const held = [p.base && `${p.base} ${base.getCode()}`, usdc && `${money(usdc)} ${quote.getCode()}`].filter(Boolean);
      log({ text: `${s.name} holds ${held.join(' and ')}.`, hash: sent.hash });
    }),
  );

  // start early in an order phase so every order lands before it closes
  const openRound = async (need: number) => {
    let m = await a.market(id);
    while (m.phase !== a.ORDER || Number(m.order_ends_at) - Date.now() / 1000 < need) {
      log({ text: `Waiting for the next round to open (${Math.ceil(Number(m.round_ends_at) - Date.now() / 1000)} s).` });
      await until(Number(m.round_ends_at) + 3);
      m = await a.market(id);
    }
    return m;
  };
  const need = Math.min(35, Number(config.order_secs) * 0.6);
  const ids: { signer: Signer; order: bigint; side: number }[] = [];
  let m = await openRound(need);
  if (m.tick_bps > config.tick_bps) {
    log({
      text: `Recent rounds were quiet, so the allowed price range is wider and a bond would be ${m.tick_bps}% of the size. A sixth account trades ${RESET.toLocaleString('en-US')} euros with itself first, which brings the bond back to ${config.tick_bps}%. Up to four minutes more.`,
    });
    const opener = keypairSigner(Keypair.random().secret(), 'Opener');
    players.push(opener);
    await friendbot(opener.address);
    await trust(opener, [base, quote]);
    const bought = await buyWithXlm(opener, [
      { asset: base, amount: String(RESET) },
      { asset: quote, amount: toDecimal(dollars(RESET)) },
    ]);
    log({ text: `Opener holds ${RESET.toLocaleString('en-US')} ${base.getCode()} and ${money(dollars(RESET))} ${quote.getCode()}.`, hash: bought.hash });
    m = await openRound(need);
    // another visitor may have traded while the account was being made
    if (m.tick_bps > config.tick_bps) {
      for (const side of [a.SELL, a.BUY]) {
        const sent = await a.placeOrder(opener, id, side, RESET * UNIT, m.reference);
        ids.push({ signer: opener, order: sent.value as bigint, side });
        log({ text: `Opener ${side === a.SELL ? 'sells' : 'buys'} ${money(RESET * UNIT)} euros at the reference of ${price(m.reference)}.`, hash: sent.hash });
      }
      await until(Number(m.round_ends_at) + 3);
      m = await openRound(need);
    }
  }
  const round = m.round;
  // limits are set in basis points from the reference: a tick can be 1 to 16 of them
  const limitAt = (bps: number) => a.priceAt(m, Math.sign(bps) * Math.max(1, Math.round(Math.abs(bps) / m.tick_bps)));
  const send = async (signer: Signer, side: number, amount: bigint, bps: number) => {
    const limit = limitAt(bps);
    const sent = await a.placeOrder(signer, id, side, amount, limit);
    ids.push({ signer, order: sent.value as bigint, side });
    log({ text: `${signer.name} ${side === a.SELL ? 'sells' : 'buys'} ${money(amount)} euros, limit ${price(limit)}.`, hash: sent.hash });
  };
  // the chain gets a hash and a bond; the trader keeps what it needs to open the order
  const seal = async (signer: Signer, side: number, amount: bigint, bps: number) => {
    const hidden: Hidden = { round, side, amount, limit: limitAt(bps), salt: crypto.getRandomValues(new Uint8Array(32)) };
    const bond = bondFor(m.reference, m.tick_bps, amount);
    const order = a.newId();
    const sent = await a.seal(signer, id, round, sealHash(id, signer.address, hidden), bond, order);
    log({ text: `${signer.name} seals an order and locks a bond of ${money(bond)} USDC.`, hash: sent.hash });
    return { signer, order, hidden, bond };
  };

  log({ text: `Round ${round} is open. Traders send orders.` });
  const [sold, walked] = await Promise.all([
    seal(treasurer, a.SELL, 1000n * UNIT, -20),
    seal(walker, a.BUY, 20n * UNIT, 10),
    send(importer, a.BUY, 300n * UNIT, 10),
  ]);
  const seen = await a.imbalance(id, round);
  log({
    text: `The public book shows ${money(seen.buy_left)} euros wanted and ${money(seen.sell_left)} euros offered. The 1,000 euro sale is not in it: the public sees only its fingerprint and its bond.`,
  });

  await until(Number(m.order_ends_at) + 3);
  while ((await a.market(id)).phase !== a.REVEAL) {
    if (Date.now() / 1000 > Number(m.reveal_ends_at) - 5)
      throw new UserError('The reveal window was missed. The sealed orders stay closed and their bonds stay in the contract. Run it again.');
    await sleep(1000);
  }
  const before = (await balance(config.quote, treasurer.address)) ?? 0n;
  const opened = await a.reveal(treasurer, id, sold.order, sold.hidden);
  ids.push({ signer: treasurer, order: sold.order, side: sold.hidden.side });
  const back = ((await balance(config.quote, treasurer.address)) ?? 0n) - before;
  if (back !== sold.bond) throw new UserError(`The Treasurer's bond did not come back in full: ${money(back)} of ${money(sold.bond)} USDC.`, opened.hash);
  log({
    text: `Treasurer opens the sealed sale: ${money(sold.hidden.amount)} euros, limit ${price(sold.hidden.limit)}. The bond of ${money(back)} USDC comes back.`,
    hash: opened.hash,
  });

  await until(Number(m.reveal_ends_at) + 3);
  const imb = await a.imbalance(id, round);
  const side = imb.sell_left > 0n ? a.BUY : a.SELL;
  const left = side === a.BUY ? imb.sell_left : imb.buy_left;
  if (left < UNIT) throw new UserError('Other visitors balanced this round, so makers have nothing to fill. Run it again.');
  log({ text: `Makers see ${money(left)} euros unfilled and compete for it.` });
  const sign = side === a.BUY ? -1 : 1;
  await Promise.all([
    send(makerA, side, min(left, 700n * UNIT), 5 * sign),
    send(makerB, side, min(left, 400n * UNIT), 2 * sign),
  ]);

  log({ text: 'Waiting for the maker phase to close.' });
  await until(Number(m.imbalance_ends_at) + 6);
  // only meaningful before the next round opens; short rounds leave a few seconds for it
  const after = await a.market(id);
  const no: string[] = [];
  if (after.round === round && after.phase === a.CLEAR)
    no.push(await refused('an order after the cutoff', () => a.simulateOrder(id, treasurer.address, a.SELL, UNIT, a.priceAt(m, 0)), 5));
  try {
    const sent = await a.clear(treasurer, id, round);
    log({ text: `Round ${round} cleared.`, hash: sent.hash });
  } catch (err) {
    // somebody else may clear first; the result below is the same either way
    if (!(await a.result(id, round))) throw err;
  }
  const result = await a.result(id, round);
  if (!result) throw new UserError('The round has no result after clearing.');
  const off = percent(Math.abs(Number(result.price - result.reference)) / Number(result.reference));
  log({
    text: `One price for everyone: ${price(result.price)} USDC per euro, ${money(result.matched)} euros traded, ${off} from the reference of ${price(result.reference)}.`,
  });

  no.push(await refused('clearing the same round twice', () => a.simulateClear(id, round), 9));
  no.push(await refused('opening the Walker’s order too late', () => a.simulateReveal(id, walker.address, walked.order, walked.hidden), 5));
  log({ text: `Your browser also asked for things the rules forbid, and the contract refused each one: ${no.join(', ')}.` });
  const kept = await a.getSealed(id, walker.address, walked.order);
  if (!kept) throw new UserError("The Walker's bond left the contract, but nobody could collect it.");
  log({ text: `The Walker never opened its order, so its bond of ${money(kept.bond)} USDC stays in the contract.` });

  let outcome: Outcome | undefined;
  for (const { signer, order, side } of ids) {
    const sent = await a.claim(signer, id, order);
    const p = sent.value as a.Payout;
    log({ text: `${signer.name} ${paid(side, p)}`, hash: sent.hash });
    if (signer === treasurer) outcome = { sold: p.filled, got: p.quote, price: result.price, bondLost: kept.bond, hash: sent.hash };
  }
  // testnet dollars are scarce, so hand them back for the next visitor
  await Promise.all(players.map((s) => sellBack(s, config.quote, quote)));
  log({ text: 'The test dollars are sold back for XLM, ready for the next visitor.' });
  log({ text: 'Done. Every order was paid from the contract at the same price.' });
  return outcome!;
}
