import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestSplit, fromDecimal, lossAgainst, toDecimal } from '../src/lib/depth.ts';

test('amounts round trip through 7 decimals', () => {
  assert.equal(fromDecimal('64676.4461173'), 646764461173n);
  assert.equal(toDecimal(646764461173n), '64676.4461173');
  assert.equal(fromDecimal('5'), 50_000_000n);
  assert.throws(() => fromDecimal('1.00000001'));
});

test('split picks the best mix, not the best single venue', () => {
  assert.deepEqual(bestSplit([0n, 10n, 12n], [0n, 9n, 11n]), { out: 19n, pathSteps: 1 });
});

test('a venue with no route for a part is skipped, not counted as zero', () => {
  assert.deepEqual(bestSplit([0n, 10n, null], [0n, 9n, 11n]), { out: 19n, pathSteps: 1 });
  assert.equal(bestSplit([0n, null], [0n, null]), null);
});

test('loss is measured against the small order rate', () => {
  // 100 units fetch 106, so 1000 should fetch 1060; 954 is a 10% loss
  assert.equal(lossAgainst(954n, 1000n, 106n, 100n), 0.1);
  assert.equal(lossAgainst(1060n, 1000n, 106n, 100n), 0);
});
