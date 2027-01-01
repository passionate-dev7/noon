/** True when the account could not fund its sealed orders as they open. The bonds come back first. */
export const unfunded = (held: { base: bigint | null; quote: bigint | null }, sells: bigint, buys: bigint, bonds: bigint) =>
  (held.base ?? 0n) < sells || (held.quote ?? 0n) + bonds < buys;

/** Empties the amount once the network took the order, so nothing is checked about an order nobody typed. A failed send keeps it. */
export async function clearing<T>(send: () => Promise<T>, setAmount: (amount: string) => void): Promise<T> {
  const sent = await send();
  setAmount('');
  return sent;
}
