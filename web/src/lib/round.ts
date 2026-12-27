// One full short round, played from the browser by four throwaway testnet accounts.
import { Keypair } from '@stellar/stellar-sdk';
import * as a from './auction.ts';
import { buyWithXlm, friendbot, keypairSigner, trust, type Signer } from './chain.ts';
import { UNIT } from './depth.ts';
import { CODES, UserError, errorCode } from './errors.ts';
import { money, price } from './format.ts';

export type Line = { text: string; hash?: string };
export type Log = (line: Line) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (unix: number) => sleep(Math.max(0, unix * 1000 - Date.now()));
const min = (x: bigint, y: bigint) => (x < y ? x : y);

export const PLAYERS = [
  { name: 'Treasurer', base: '10', quote: null },
  { name: 'Importer', base: null, quote: '5' },
  { name: 'Maker A', base: '7', quote: '10' },
  { name: 'Maker B', base: '4', quote: '6' },
] as const;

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
        ...(p.quote ? [{ asset: quote, amount: p.quote }] : []),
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
  const send = async (signer: Signer, side: number, amount: bigint, ticks: number) => {
    const limit = a.priceAt(m, ticks);
    // another visitor's order can land first and fail this one, so it gets a second and third go
    let sent;
    for (let attempt = 1; !sent; attempt++) {
      try {
        sent = await a.placeOrder(signer, id, side, amount, limit);
      } catch (err) {
        if (attempt === 3 || !(err as { refused?: boolean }).refused) throw err;
      }
    }
    ids.push({ signer, order: sent.value as bigint });
    log({ text: `${signer.name} ${side === a.SELL ? 'sells' : 'buys'} ${money(amount)} euros, limit ${price(limit)}.`, hash: sent.hash });
  };

  log({ text: `Round ${round} is open. Traders send orders.` });
  // one after another: two orders prepared at the same moment cannot both land
  await send(treasurer, a.SELL, 10n * UNIT, -20);
  await send(importer, a.BUY, 3n * UNIT, 10);

  await until(Number(m.order_ends_at) + 3);
  const imb = await a.imbalance(id, round);
  const side = imb.sell_left > 0n ? a.BUY : a.SELL;
  const left = side === a.BUY ? imb.sell_left : imb.buy_left;
  if (left < UNIT) throw new UserError('Other visitors balanced this round, so makers have nothing to fill. Run it again.');
  log({ text: `Makers see ${money(left)} euros unfilled and compete for it.` });
  const sign = side === a.BUY ? -1 : 1;
  await send(makerA, side, min(left, 7n * UNIT), 10 * sign);
  await send(makerB, side, min(left, 4n * UNIT), 5 * sign);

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
  log({ text: `One price for everyone: ${price(result.price)} USDC per euro, ${money(result.matched)} euros traded.` });

  await refused('clearing the same round twice', () => a.simulateClear(id, round), 9, log);

  for (const { signer, order } of ids) {
    const sent = await a.claim(signer, id, order);
    const p = sent.value as a.Payout;
    log({
      text: `${signer.name} traded ${money(p.filled)} euros and received ${money(p.base)} ${base.getCode()} and ${money(p.quote)} ${quote.getCode()}.`,
      hash: sent.hash,
    });
  }
  log({ text: 'Done. Every order was paid from the contract at the same price.' });
}
