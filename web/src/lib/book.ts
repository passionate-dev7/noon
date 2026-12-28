import { money } from './format.ts';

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

/** The clearing rule over the 101 ticks: the most matched size, where volumes within 1% of the largest count
 *  as equal, then nearest the reference (tick 50), then lower. With nothing matched the price is the reference. */
export function meet(book: Level[]): Meeting {
  const at = (p: number) => {
    let demand = 0n;
    let supply = 0n;
    for (const l of book) {
      if (l.tick >= p) demand += l.wanted;
      if (l.tick <= p) supply += l.offered;
    }
    const matched = demand < supply ? demand : supply;
    return { tick: p, matched, offeredLeft: supply - matched, wantedLeft: demand - matched };
  };
  const all = Array.from({ length: 101 }, (_, p) => at(p));
  const most = all.reduce((m, x) => (x.matched > m ? x.matched : m), 0n);
  if (most === 0n)
    return {
      tick: 50,
      matched: 0n,
      offeredLeft: book.reduce((n, l) => n + l.offered, 0n),
      wantedLeft: book.reduce((n, l) => n + l.wanted, 0n),
    };
  // a stable sort keeps the lower tick first among equals
  return all.filter((x) => x.matched >= most - most / 100n).sort((a, b) => Math.abs(a.tick - 50) - Math.abs(b.tick - 50))[0];
}

/** A claim in one sentence. A buyer's leftover dollars and a seller's leftover euros come back with it. */
export const paid = (side: number, p: { filled: bigint; base: bigint; quote: bigint }) => {
  const sells = side === 1;
  const back = sells ? p.base : p.quote;
  const rest = back > 0n ? ` ${money(back)} ${sells ? 'euros' : 'USDC'} came back unused.` : '';
  if (p.filled === 0n) return `traded nothing.${rest}`;
  return (sells ? `sold ${money(p.filled)} euros for ${money(p.quote)} USDC.` : `bought ${money(p.filled)} euros.`) + rest;
};
