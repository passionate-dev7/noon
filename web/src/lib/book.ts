export type Level = { tick: number; offered: bigint; wanted: bigint };

/** Euro size per price tick, highest price first. Side 1 sells euros, side 0 buys them. */
export function levels(orders: { tick: number; side: number; amount: bigint; cancelled: boolean }[]): Level[] {
  const by = new Map<number, Level>();
  for (const o of orders) {
    if (o.cancelled) continue;
    const l = by.get(o.tick) ?? { tick: o.tick, offered: 0n, wanted: 0n };
    if (o.side === 1) l.offered += o.amount;
    else l.wanted += o.amount;
    by.set(o.tick, l);
  }
  return [...by.values()].sort((a, b) => b.tick - a.tick);
}
