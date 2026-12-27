// One full short round, played from the browser by four throwaway testnet accounts.
import { Keypair } from '@stellar/stellar-sdk';
import * as a from './auction.ts';
import { balance, buyWithXlm, friendbot, keypairSigner, sellForXlm, trust, type Signer } from './chain.ts';
import { UNIT, toDecimal } from './depth.ts';
import { CODES, UserError, errorCode } from './errors.ts';
import { money, percent, price } from './format.ts';

export type Line = { text: string; hash?: string };
export type Log = (line: Line) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (unix: number) => sleep(Math.max(0, unix * 1000 - Date.now()));
const min = (x: bigint, y: bigint) => (x < y ? x : y);

export const PLAYERS = [
  { name: 'Treasurer', base: '1000', euros: null },
  { name: 'Importer', base: null, euros: 300n },
  { name: 'Maker A', base: '700', euros: 700n },
  { name: 'Maker B', base: '400', euros: 400n },
] as const;
// a round that trades 1,000 euros or more moves the reference and resets the tick

/** Asks the contract to run a call that must fail, and reports which error it answers. */
async function refused(label: string, call: () => Promise<unknown>, expect: number, log: Log) {
  try {
    await call();
  } catch (err) {
    if (errorCode(err) !== expect) throw err;
    log({ text: `Refused, as it must be: ${label} (${CODES[expect][0]}, simulated).` });
    return;
  }
  throw new UserError(`The contract accepted a call it should refuse: ${label}.`);
}

export async function playRound(id: string, log: Log) {
  const config = await a.config(id);
  const { base, quote } = await a.assets(config);
  const { reference } = await a.market(id);
  // each buyer gets 2% over the reference, enough for its limit on any tick size
  const dollars = (euros: bigint) => String((euros * reference * 102n) / (100n * a.SCALE) + 1n);
  const players: Signer[] = PLAYERS.map((p) => keypairSigner(Keypair.random().secret(), p.name));
  const [treasurer, importer, makerA, makerB] = players;

  log({ text: 'Creating four testnet accounts and buying their test money. About half a minute.' });
  await Promise.all(
    players.map(async (s, i) => {
      const p = PLAYERS[i];
      await friendbot(s.address);
      await trust(s, [base, quote]);
      const wants = [
        ...(p.base ? [{ asset: base, amount: p.base }] : []),
        ...(p.euros ? [{ asset: quote, amount: dollars(p.euros) }] : []),
      ];
      const sent = await buyWithXlm(s, wants);
      log({ text: `${s.name} holds ${wants.map((w) => `${w.amount} ${w.asset.getCode()}`).join(' and ')}.`, hash: sent.hash });
    }),
  );

  // start early in an order phase so both orders land before it closes
  const need = Math.min(30, Number(config.order_secs) * 0.6);
  let m = await a.market(id);
  while (m.phase !== a.ORDER || Number(m.order_ends_at) - Date.now() / 1000 < need) {
    log({ text: `Waiting for the next round to open (${Math.ceil(Number(m.round_ends_at) - Date.now() / 1000)} s).` });
    await until(Number(m.round_ends_at) + 3);
    m = await a.market(id);
  }
  const round = m.round;
  const ids: { signer: Signer; order: bigint }[] = [];
  // limits are set in basis points from the reference: a tick can be 1 to 16 of them
  const send = async (signer: Signer, side: number, amount: bigint, bps: number) => {
    const ticks = Math.sign(bps) * Math.max(1, Math.round(Math.abs(bps) / m.tick_bps));
    const limit = a.priceAt(m, ticks);
    const sent = await a.placeOrder(signer, id, side, amount, limit);
    ids.push({ signer, order: sent.value as bigint });
    log({ text: `${signer.name} ${side === a.SELL ? 'sells' : 'buys'} ${money(amount)} euros, limit ${price(limit)}.`, hash: sent.hash });
  };

  log({ text: `Round ${round} is open. Traders send orders.` });
  await Promise.all([send(treasurer, a.SELL, 1000n * UNIT, -20), send(importer, a.BUY, 300n * UNIT, 10)]);

  await until(Number(m.order_ends_at) + 3);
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
  if (after.round === round && after.phase === a.CLEAR)
    await refused(
      'an order after the cutoff',
      () => a.simulateOrder(id, treasurer.address, a.SELL, UNIT, a.priceAt(m, 0)),
      5,
      log,
    );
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

  await refused('clearing the same round twice', () => a.simulateClear(id, round), 9, log);

  for (const { signer, order } of ids) {
    const sent = await a.claim(signer, id, order);
    const p = sent.value as a.Payout;
    log({
      text: `${signer.name} traded ${money(p.filled)} euros and received ${money(p.base)} ${base.getCode()} and ${money(p.quote)} ${quote.getCode()}.`,
      hash: sent.hash,
    });
  }
  // testnet dollars are scarce, so hand them back for the next visitor
  await Promise.all(
    players.map(async (s) => {
      const left = await balance(config.quote, s.address);
      if (left) await sellForXlm(s, quote, toDecimal(left));
    }),
  );
  log({ text: 'The test dollars are sold back for XLM, ready for the next visitor.' });
  log({ text: 'Done. Every order was paid from the contract at the same price.' });
}
