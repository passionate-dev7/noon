import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levels, meet, paid } from '../src/lib/book.ts';

test('orders add up per tick and side, cancelled ones drop out, high price first', () => {
  const o = (tick: number, side: number, amount: bigint, cancelled = false) => ({ tick, side, amount, cancelled });
  assert.deepEqual(levels([o(30, 1, 5n), o(60, 0, 3n), o(30, 1, 2n), o(30, 0, 1n), o(70, 0, 9n, true)]), [
    { tick: 60, offered: 0n, wanted: 3n },
    { tick: 30, offered: 7n, wanted: 1n },
  ]);
});

test('the meeting price follows the worked example in contracts/CALLS.md', () => {
  const l = (k: number, offered: bigint, wanted: bigint) => ({ tick: k + 50, offered, wanted });
  const start = [l(10, 0n, 30_000n), l(-20, 100_000n, 0n)];
  assert.deepEqual(meet(start), { tick: 50, matched: 30_000n, offeredLeft: 70_000n, wantedLeft: 0n });
  const withMakers = [...start, l(-5, 0n, 40_000n), l(-10, 0n, 70_000n)];
  assert.deepEqual(meet(withMakers), { tick: 40, matched: 100_000n, offeredLeft: 0n, wantedLeft: 40_000n });
  assert.deepEqual(meet([l(0, 5n, 0n)]), { tick: 50, matched: 0n, offeredLeft: 5n, wantedLeft: 0n });
});

test('a claim says what was traded and what came back', () => {
  const E = 10_000_000n;
  assert.equal(paid(1, { filled: 1000n * E, base: 0n, quote: 1059n * E }), 'sold 1,000.00 euros for 1,059.00 USDC.');
  assert.equal(paid(1, { filled: 600n * E, base: 400n * E, quote: 635n * E }), 'sold 600.00 euros for 635.00 USDC. 400.00 euros came back unused.');
  assert.equal(paid(0, { filled: 300n * E, base: 300n * E, quote: 2n * E }), 'bought 300.00 euros. 2.00 USDC came back unused.');
  assert.equal(paid(0, { filled: 0n, base: 0n, quote: 318n * E }), 'traded nothing. 318.00 USDC came back unused.');
});
