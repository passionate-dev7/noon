import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearedRound, type Event } from '../src/lib/events.ts';

const ev = (name: string, owner: string, round: bigint, data: object, tx: string): Event => ({ topics: [name, owner, round], data, tx });
const placed = (owner: string, round: bigint, id: bigint) =>
  ev('order_placed', owner, round, { id, side: 1, amount: 10n, limit_price: 1n, tick: 50 }, `p${id}`);
const cleared = (round: bigint, matched: bigint): Event => ({ topics: ['cleared', round], data: { price: 1n, matched }, tx: `c${round}` });

const log = [
  placed('A', 1n, 1n),
  placed('B', 1n, 2n),
  ev('order_cancelled', 'B', 1n, { id: 2n }, 'x'),
  cleared(1n, 10n),
  ev('claimed', 'A', 1n, { id: 1n, filled: 10n, base: 0n, quote: 11n }, 'k1'),
  placed('A', 2n, 3n),
  cleared(2n, 0n),
];

test('the newest round that traded is picked, with fills and without cancelled orders', () => {
  const r = clearedRound(log)!;
  assert.equal(r.round, 1n);
  assert.equal(r.tx, 'c1');
  assert.deepEqual(r.orders.map((o) => [o.tx, o.fill?.tx, o.fill?.quote]), [['p1', 'k1', 11n]]);
});

test('a named round that did not trade, or no round at all, gives nothing', () => {
  assert.equal(clearedRound(log, 2n), null);
  assert.equal(clearedRound([]), null);
});
