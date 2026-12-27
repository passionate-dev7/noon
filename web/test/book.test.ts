import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levels } from '../src/lib/book.ts';

test('orders add up per tick and side, cancelled ones drop out, high price first', () => {
  const o = (tick: number, side: number, amount: bigint, cancelled = false) => ({ tick, side, amount, cancelled });
  assert.deepEqual(levels([o(30, 1, 5n), o(60, 0, 3n), o(30, 1, 2n), o(30, 0, 1n), o(70, 0, 9n, true)]), [
    { tick: 60, offered: 0n, wanted: 3n },
    { tick: 30, offered: 7n, wanted: 1n },
  ]);
});
