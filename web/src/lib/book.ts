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

export type Meeting = { tick: number; matched: bigint; offeredLeft: bigint; wantedLeft: bigint };

/** The clearing rule of contracts/INTERFACE.md over the 101 ticks: most matched, then smallest leftover,
 *  then nearest the reference (tick 50), then the lower tick. With nothing matched the price is the reference. */
export function meet(book: Level[]): Meeting {
  const abs = (x: bigint) => (x < 0n ? -x : x);
  let best: Meeting = { tick: 50, matched: 0n, offeredLeft: 0n, wantedLeft: 0n };
  for (let p = 0; p <= 100; p++) {
    let demand = 0n;
    let supply = 0n;
    for (const l of book) {
      if (l.tick >= p) demand += l.wanted;
      if (l.tick <= p) supply += l.offered;
    }
    const matched = demand < supply ? demand : supply;
    const next = { tick: p, matched, offeredLeft: supply - matched, wantedLeft: demand - matched };
    const gap = abs(demand - supply);
    const bestGap = abs(best.offeredLeft - best.wantedLeft);
    const wins =
      matched > best.matched ||
      (matched === best.matched && matched > 0n && (gap < bestGap || (gap === bestGap && Math.abs(p - 50) < Math.abs(best.tick - 50))));
    if (wins) best = next;
  }
  if (best.matched === 0n) {
    best.offeredLeft = book.reduce((n, l) => n + l.offered, 0n);
    best.wantedLeft = book.reduce((n, l) => n + l.wanted, 0n);
  }
  return best;
}
