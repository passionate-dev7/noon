import { Asset, scValToNative, xdr } from '@stellar/stellar-sdk';
import { addr, i128, invoke, server, u32, u64, view, withTimeout, type Progress, type Signer } from './chain.ts';
import { UserError, errorCode } from './errors.ts';

export const SCALE = 10_000_000n;
export const BUY = 0;
export const SELL = 1;
export const ORDER = 0;
export const IMBALANCE = 1;
export const CLEAR = 2;

export type Config = {
  base: string;
  quote: string;
  genesis: bigint;
  period_secs: bigint;
  order_secs: bigint;
  imbalance_secs: bigint;
  start_price: bigint;
  tick_bps: number;
};
export type Market = {
  round: bigint;
  phase: number;
  order_ends_at: bigint;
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
export type RoundResult = { price: bigint; matched: bigint; reference: bigint };
export type Payout = { filled: bigint; base: bigint; quote: bigint };

export const config = (id: string) => view<Config>(id, 'config');
export const market = (id: string) => view<Market>(id, 'market');
export const imbalance = (id: string, round: bigint) => view<Imbalance>(id, 'imbalance', [u64(round)]);

/** null when the order was cancelled or claimed */
export async function getOrder(id: string, order: bigint): Promise<Order | null> {
  try {
    return await view<Order>(id, 'get_order', [u64(order)]);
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
  view<bigint>(id, 'order', [addr(who), u32(side), i128(amount), i128(limit)]);

/** The two Stellar assets behind the contract's token addresses, as named by the tokens themselves. */
export async function assets(c: Config): Promise<{ base: Asset; quote: Asset }> {
  const one = async (token: string) => {
    const [code, issuer] = (await view<string>(token, 'name')).split(':');
    return new Asset(code, issuer);
  };
  const [base, quote] = await Promise.all([one(c.base), one(c.quote)]);
  return { base, quote };
}

export async function placeOrder(signer: Signer, id: string, side: number, amount: bigint, limit: bigint, progress?: Progress) {
  try {
    return await invoke(signer, id, 'order', [addr(signer.address), u32(side), i128(amount), i128(limit)], progress);
  } catch (err) {
    // the order id is assigned on the ledger, so an order that lands first makes this one's footprint stale
    if (err instanceof UserError && (err as { refused?: boolean }).refused)
      throw Object.assign(new UserError('Another order landed first, so this one did not go in. Nothing moved. Send it again.', err.hash), {
        refused: true,
      });
    throw err;
  }
}
export const cancel = (signer: Signer, id: string, order: bigint, progress?: Progress) =>
  invoke(signer, id, 'cancel', [u64(order)], progress);
export const clear = (signer: Signer, id: string, round: bigint, progress?: Progress) =>
  invoke(signer, id, 'clear', [u64(round)], progress);
export const claim = (signer: Signer, id: string, order: bigint, progress?: Progress) =>
  invoke(signer, id, 'claim', [u64(order)], progress);

export type Placed = { id: bigint; owner: string; round: bigint; side: number; amount: bigint; limit: bigint; tick: number; cancelled: boolean };

/** Orders since `since` (unix seconds), rebuilt from contract events. RPC keeps events for about a week. */
export async function orders(contract: string, since: number): Promise<Placed[]> {
  const { sequence } = await withTimeout(server.getLatestLedger());
  // ledgers close about every 5 s; dividing by 4 reaches back a little further than needed
  const back = Math.ceil((Date.now() / 1000 - since) / 4) + 20;
  const filters = [{ type: 'contract' as const, contractIds: [contract] }];
  const found = new Map<bigint, Placed>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await withTimeout(
      server.getEvents(
        cursor ? { cursor, filters, limit: 1000 } : { startLedger: Math.max(1, sequence - Math.min(back, 110_000)), filters, limit: 1000 },
      ),
      30_000,
    );
    for (const e of res.events) {
      const [name, owner, round] = e.topic.map((t: xdr.ScVal) => scValToNative(t));
      if (name !== 'order_placed' && name !== 'order_cancelled') continue;
      const d = scValToNative(e.value);
      if (name === 'order_cancelled') {
        const o = found.get(d.id);
        if (o) o.cancelled = true;
      } else {
        found.set(d.id, { id: d.id, owner, round, side: Number(d.side), amount: d.amount, limit: d.limit_price, tick: Number(d.tick), cancelled: false });
      }
    }
    // the cursor carries the ledger it has scanned to in its upper 32 bits
    const scanned = res.cursor ? Number(BigInt(res.cursor.split('-')[0]) >> 32n) : res.latestLedger;
    if (res.cursor === cursor || scanned >= res.latestLedger) break;
    cursor = res.cursor;
  }
  return [...found.values()];
}

export const roundStart = (c: Config, round: bigint) => Number(c.genesis + round * c.period_secs);

/** The price `ticks` steps away from the reference, as the contract builds its grid. */
export const priceAt = (m: Market, ticks: number) => m.reference + (m.reference * BigInt(ticks) * BigInt(m.tick_bps)) / 10_000n;

/** Quote locked by a buy, rounded up as the contract does. */
export const buyCost = (amount: bigint, limit: bigint) => (amount * limit + SCALE - 1n) / SCALE;
