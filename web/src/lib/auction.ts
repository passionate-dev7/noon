import { Asset, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { addr, i128, invoke, server, u32, u64, view, withTimeout, type Progress, type Signer } from './chain.ts';
import { errorCode } from './errors.ts';
import type { SizeRun } from '../config.ts';
import type { Hidden } from './seal.ts';
import { clearedRound, placedOrders, type Event, type Placed, type SealedOrder } from './events.ts';
export type { Placed, SealedOrder };

export const SCALE = 10_000_000n;
export const BUY = 0;
export const SELL = 1;
export const ORDER = 0;
export const IMBALANCE = 1;
export const CLEAR = 2;
export const REVEAL = 3;

export type Config = {
  base: string;
  quote: string;
  genesis: bigint;
  period_secs: bigint;
  order_secs: bigint;
  /** 0 when sealed orders are off, and on contracts deployed before they existed */
  reveal_secs: bigint;
  imbalance_secs: bigint;
  start_price: bigint;
  tick_bps: number;
};
export type Market = {
  round: bigint;
  phase: number;
  order_ends_at: bigint;
  reveal_ends_at: bigint;
  imbalance_ends_at: bigint;
  round_ends_at: bigint;
  reference: bigint;
  tick_bps: number;
  min_price: bigint;
  max_price: bigint;
  last_price: bigint;
  last_trade_round?: bigint | null;
};
export type Imbalance = { price: bigint; matched: bigint; buy_left: bigint; sell_left: bigint };
export type Order = { round: bigint; owner: string; side: number; amount: bigint; limit_price: bigint; tick: number; locked: bigint };
export type RoundResult = { price: bigint; matched: bigint; reference: bigint; tick_bps: number };
export type Sealed = { round: bigint; hash: Uint8Array; bond: bigint };
export type Payout = { filled: bigint; base: bigint; quote: bigint };

// an older deployment has neither field: it has no reveal phase, so that phase ends where orders end
export const config = async (id: string): Promise<Config> => {
  const c = await view<Config>(id, 'config');
  return { ...c, reveal_secs: c.reveal_secs ?? 0n };
};
export const market = async (id: string): Promise<Market> => {
  const m = await view<Market>(id, 'market');
  return { ...m, reveal_ends_at: m.reveal_ends_at ?? m.order_ends_at };
};
export const imbalance = (id: string, round: bigint) => view<Imbalance>(id, 'imbalance', [u64(round)]);

/** null when the order was cancelled or claimed */
export async function getOrder(id: string, owner: string, order: bigint): Promise<Order | null> {
  try {
    return await view<Order>(id, 'get_order', [addr(owner), u64(order)]);
  } catch (err) {
    if (errorCode(err) === 11) return null;
    throw err;
  }
}

/** null when the order was revealed or never sealed */
export async function getSealed(id: string, owner: string, order: bigint): Promise<Sealed | null> {
  try {
    return await view<Sealed>(id, 'get_sealed', [addr(owner), u64(order)]);
  } catch (err) {
    if (errorCode(err) === 11) return null;
    throw err;
  }
}

/** null when the round had no orders or is not cleared yet */
export async function result(id: string, round: bigint): Promise<RoundResult | null> {
  try {
    return await view<RoundResult>(id, 'result', [u64(round)]);
  } catch (err) {
    if (errorCode(err) === 10) return null;
    throw err;
  }
}

export const simulateClear = (id: string, round: bigint) => view<RoundResult>(id, 'clear', [u64(round)]);
/** Simulation only: nothing is signed, so this shows what the contract would answer. */
export const simulateOrder = (id: string, who: string, side: number, amount: bigint, limit: bigint) =>
  view<bigint>(id, 'order', [addr(who), u32(side), i128(amount), i128(limit), u64(newId())]);

/** The two Stellar assets behind the contract's token addresses, as named by the tokens themselves. */
export async function assets(c: Config): Promise<{ base: Asset; quote: Asset }> {
  const one = async (token: string) => {
    const [code, issuer] = (await view<string>(token, 'name')).split(':');
    return new Asset(code, issuer);
  };
  const [base, quote] = await Promise.all([one(c.base), one(c.quote)]);
  return { base, quote };
}

/** The caller picks the order id before signing, so two orders prepared at once never collide. */
export const newId = () => crypto.getRandomValues(new BigUint64Array(1))[0];

export const placeOrder = (signer: Signer, id: string, side: number, amount: bigint, limit: bigint, progress?: Progress) =>
  invoke(signer, id, 'order', [addr(signer.address), u32(side), i128(amount), i128(limit), u64(newId())], progress);
export const sealArgs = (who: string, round: bigint, hash: Uint8Array, bond: bigint, order: bigint) => [
  addr(who),
  u64(round),
  nativeToScVal(hash, { type: 'bytes' }),
  i128(bond),
  u64(order),
];
export const seal = (signer: Signer, id: string, round: bigint, hash: Uint8Array, bond: bigint, order: bigint, progress?: Progress) =>
  invoke(signer, id, 'seal', sealArgs(signer.address, round, hash, bond, order), progress);
export const reveal = (signer: Signer, id: string, order: bigint, h: Hidden, progress?: Progress) =>
  invoke(signer, id, 'reveal', revealArgs(signer.address, order, h), progress);
/** Simulation only, like simulateOrder. */
export const simulateReveal = (id: string, who: string, order: bigint, h: Hidden) => view<bigint>(id, 'reveal', revealArgs(who, order, h));
export const revealArgs = (who: string, order: bigint, h: Hidden) => [
  addr(who),
  u64(order),
  u32(h.side),
  i128(h.amount),
  i128(h.limit),
  nativeToScVal(h.salt, { type: 'bytes' }),
];
export const cancel = (signer: Signer, id: string, order: bigint, progress?: Progress) =>
  invoke(signer, id, 'cancel', [addr(signer.address), u64(order)], progress);
export const clear = (signer: Signer, id: string, round: bigint, progress?: Progress) =>
  invoke(signer, id, 'clear', [u64(round)], progress);
export const claim = (signer: Signer, id: string, order: bigint, progress?: Progress) =>
  invoke(signer, id, 'claim', [addr(signer.address), u64(order)], progress);

/** Contract events since `since` (unix seconds). RPC keeps them for about a week. */
export async function events(contract: string, since: number): Promise<Event[]> {
  const { sequence } = await withTimeout(server.getLatestLedger());
  // ledgers close about every 5 s; dividing by 4 reaches back a little further than needed
  const back = Math.ceil((Date.now() / 1000 - since) / 4) + 20;
  const filters = [{ type: 'contract' as const, contractIds: [contract] }];
  const found: Event[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await withTimeout(
      server.getEvents(
        cursor ? { cursor, filters, limit: 1000 } : { startLedger: Math.max(1, sequence - Math.min(back, 110_000)), filters, limit: 1000 },
      ),
      30_000,
    );
    for (const e of res.events)
      found.push({ topics: e.topic.map((t: xdr.ScVal) => scValToNative(t)), data: scValToNative(e.value), tx: e.txHash });
    // the cursor carries the ledger it has scanned to in its upper 32 bits
    const scanned = res.cursor ? Number(BigInt(res.cursor.split('-')[0]) >> 32n) : res.latestLedger;
    if (res.cursor === cursor || scanned >= res.latestLedger) break;
    cursor = res.cursor;
  }
  return found;
}

/** The newest round that traded among the last week's, from the first of these auctions that has one. */
export async function lastCleared(contracts: string[]) {
  for (const id of contracts) {
    const found = clearedRound(await events(id, Date.now() / 1000 - 6 * 86_400));
    if (!found) continue;
    const r = await result(id, found.round);
    if (r) return { ...found, id, result: r };
  }
  return null;
}

/** The recorded large round: its price from the contract, its book from the events while RPC still has them. */
export async function recordedRound(run: SizeRun) {
  const r = await result(run.auction, 0n);
  if (!r) return null;
  const found = await events(run.auction, Date.parse(run.run_at) / 1000 - 1800).then(
    (e) => clearedRound(e, 0n),
    () => null,
  );
  return { id: run.auction, round: 0n, result: r, orders: found?.orders ?? [], tx: run.steps.find((s) => s.step.startsWith('clear '))!.hash };
}

export const orders = async (contract: string, since: number) => placedOrders(await events(contract, since));

export const roundStart = (c: Config, round: bigint) => Number(c.genesis + round * c.period_secs);
/** When the makers' phase of a round ends: the earliest a round can be cleared. */
export const imbalanceEnd = (c: Config, round: bigint) => roundStart(c, round) + Number(c.order_secs + c.reveal_secs + c.imbalance_secs);

/** The price `ticks` steps away from the reference, as the contract builds its grid. */
export const priceAt = (m: Pick<Market, 'reference' | 'tick_bps'>, ticks: number) => m.reference + (m.reference * BigInt(ticks) * BigInt(m.tick_bps)) / 10_000n;

/** Quote locked by a buy, rounded up as the contract does. */
export const buyCost = (amount: bigint, limit: bigint) => (amount * limit + SCALE - 1n) / SCALE;
