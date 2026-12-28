import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGES, at, replay } from '../src/lib/replay.ts';
import { levels, meet } from '../src/lib/book.ts';

const run = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8')).size_run;
const r = replay(run);
const E = 10_000_000n;

test('the replay reads the recorded sale: the bond, the sale and the three bids under the reference', () => {
  assert.equal(r.bond, 10_652_306_000n);
  assert.deepEqual([r.seller.amount, r.seller.under, r.seller.tick], [100_000n * E, 20, 30]);
  assert.deepEqual(r.bids.map((b) => [b.amount / E, b.under, b.tick]), [[30_000n, 5, 45], [40_000n, 10, 40], [45_000n, 15, 35]]);
});

test('the leftover shrinks as each maker bids, and the book is empty while the sale is sealed', () => {
  const stages = Array.from({ length: STAGES }, (_, i) => at(r, i));
  assert.deepEqual(stages[0], { orders: [], leftover: null });
  assert.deepEqual(stages.slice(1).map((s) => s.leftover! / E), [100_000n, 70_000n, 30_000n, 0n, 0n]);
});

test('the last stage meets at the price the contract recorded, for the whole sale', () => {
  const end = meet(levels(at(r, STAGES - 1).orders));
  assert.equal(r.reference + (r.reference * BigInt((end.tick - 50) * r.tickBps)) / 10_000n, BigInt(run.clearing_price));
  assert.equal(end.matched, BigInt(run.sold));
  assert.equal(r.got, BigInt(run.fills[0].usdc));
});
