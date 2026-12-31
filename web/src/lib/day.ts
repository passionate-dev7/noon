/** The daily auction's clock in UTC hours, as its contract is configured: orders open again at 13:05 and close at 10:30. */
export const PHASES = [
  { from: 13 + 5 / 60, name: 'Orders', says: 'Send an open order or a sealed one. You can still cancel your order.' },
  { from: 10.5, name: 'Sealed orders open', says: 'No new order comes in. A sealed order that stays shut loses its bond.' },
  { from: 11, name: 'Makers bid', says: 'The size left without a match is public. Makers, the trading firms of this auction, bid for it.' },
  { from: 12, name: 'One price', says: 'Every order that trades gets the same price.' },
];

/** Index of the phase that runs at an hour from 0 to 24. */
export const phaseAt = (hour: number) => (hour >= PHASES[0].from || hour < PHASES[1].from ? 0 : hour < PHASES[2].from ? 1 : hour < PHASES[3].from ? 2 : 3);

export const clock = (hour: number) => {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** The same moment on the visitor's own clock. */
export function local(hour: number, today = new Date()) {
  const at = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 0, Math.round(hour * 60)));
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

type Lengths = { genesis: bigint; period_secs: bigint; order_secs: bigint; reveal_secs: bigint; imbalance_secs: bigint };

/** A round as a visitor knows it: the UTC day its price is set. */
export const roundDay = (c: Lengths, round: bigint) =>
  new Date(Number(c.genesis + round * c.period_secs + c.order_secs + c.reveal_secs + c.imbalance_secs) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
