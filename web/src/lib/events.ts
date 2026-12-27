// The auction's events turned into orders and fills. Pure, so it can be tested.
export type Event = { topics: any[]; data: any; tx: string };

export type Placed = {
  id: bigint;
  owner: string;
  round: bigint;
  side: number;
  amount: bigint;
  limit: bigint;
  tick: number;
  cancelled: boolean;
  tx: string;
  fill?: { filled: bigint; base: bigint; quote: bigint; tx: string };
};

/** Every order in the events, with its cancellation or claim applied. Events must be in ledger order. */
export function placedOrders(events: Event[]): Placed[] {
  const found = new Map<string, Placed>();
  for (const { topics, data: d, tx } of events) {
    const [name, owner, round] = topics;
    const key = `${owner}:${d.id}`;
    if (name === 'order_placed')
      found.set(key, { id: d.id, owner, round, side: Number(d.side), amount: d.amount, limit: d.limit_price, tick: Number(d.tick), cancelled: false, tx });
    const o = found.get(key);
    if (o && name === 'order_cancelled') o.cancelled = true;
    if (o && name === 'claimed') o.fill = { filled: d.filled, base: d.base, quote: d.quote, tx };
  }
  return [...found.values()];
}

/** The given round, or the newest one that traded: its clearing transaction and its orders. */
export function clearedRound(events: Event[], round?: bigint): { round: bigint; tx: string; orders: Placed[] } | null {
  const cleared = events
    .filter((e) => e.topics[0] === 'cleared' && e.data.matched > 0n && (round === undefined || e.topics[1] === round))
    .pop();
  if (!cleared) return null;
  const r: bigint = cleared.topics[1];
  return { round: r, tx: cleared.tx, orders: placedOrders(events).filter((o) => o.round === r && !o.cancelled) };
}
