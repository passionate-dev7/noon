export class UserError extends Error {
  hash?: string;
  constructor(message: string, hash?: string) {
    super(message);
    this.name = 'UserError';
    this.hash = hash;
  }
}

/** Contract error codes, from contracts/CALLS.md. */
export const CODES: Record<number, [name: string, text: string]> = {
  1: ['BadConfig', 'The contract was set up with bad settings.'],
  2: ['BadAmount', 'The amount is out of range. The smallest order is 1 euro.'],
  3: ['BadLimit', 'The limit price is out of range.'],
  4: ['LimitOutsideWindow', "No price in this round's window can meet that limit."],
  5: ['WrongPhase', 'The round is not in the right phase for this.'],
  6: ['NoImbalance', 'There is nothing left to fill on that side.'],
  7: ['AboveImbalance', "The order is larger than the other side's orders."],
  8: ['TooEarly', 'The round has not finished its maker phase yet.'],
  9: ['AlreadyCleared', 'This round is already cleared.'],
  10: ['NoOrders', 'This round has no result.'],
  11: ['NoOrder', 'This order does not exist any more: cancelled or already claimed.'],
  12: ['DuplicateOrder', 'You already have an open order under this number. Send it again.'],
  13: ['BondTooSmall', 'The bond is too small for this size.'],
  14: ['WrongReveal', 'This does not match the sealed order.'],
};

/** True when the network certainly did not take the transaction: it was never sent, or it was refused. */
export const notSent = (err: unknown) => !(err as UserError)?.hash || (err as { refused?: boolean }).refused === true;

export const errorCode = (err: unknown) => Number(/Error\(Contract, #(\d+)\)/.exec(String(err))?.[1] ?? 0);

export function explain(err: unknown): string {
  const text = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
  if (/trustline entry is missing|trustline is missing/i.test(text))
    return 'This account has no trustline for that asset yet. Get test funds first.';
  if (/balance is not sufficient|resulting balance is not within|underfunded/i.test(text))
    return 'Not enough balance for this amount.';
  const code = errorCode(text);
  if (code && CODES[code]) return CODES[code][1];
  if (/reject|denied|declined|cancel/i.test(text)) return 'Signing was cancelled. Nothing was sent.';
  if (/timed out|failed to fetch|network/i.test(text)) return 'Testnet did not answer. Try again.';
  return text.slice(0, 200);
}
