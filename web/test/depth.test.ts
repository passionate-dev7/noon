import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT, bestSplit, fromDecimal, lossAgainst, readDepth, readDepthShared, toDecimal } from '../src/lib/depth.ts';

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

const horizon = (url: string) =>
  url.endsWith('.org/') ? { history_latest_ledger: 7 } : { _embedded: { records: [{ destination_amount: '106.0000000' }] } };

/** fetch stand-in: Horizon answers, Aquarius is rate limited and so fails without a response, as a browser sees it */
function stubFetch(aquaUp: boolean, calls: string[] = []) {
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    if (url.includes('aqua.network')) {
      if (!aquaUp) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ success: true, amount: '1060000000' }));
    }
    return new Response(JSON.stringify(horizon(url)));
  }) as typeof fetch;
  return calls;
}

test('when Aquarius fails the read fails fast and returns no figure', async () => {
  stubFetch(false);
  const t0 = Date.now();
  await assert.rejects(readDepth(100_000n * UNIT), /Aquarius did not answer/);
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('one read serves the same size for a minute, and a fresh ask reads again', async () => {
  const calls = stubFetch(true);
  const aqua = () => calls.filter((u) => u.includes('aqua.network')).length;
  const a = await readDepthShared(777n * UNIT);
  assert.equal(aqua(), 11);
  assert.equal(await readDepthShared(777n * UNIT), a);
  assert.equal(aqua(), 11);
  await readDepthShared(777n * UNIT, true);
  assert.equal(aqua(), 22);
});

test('a failed read is not kept', async () => {
  stubFetch(false);
  await assert.rejects(readDepthShared(555n * UNIT));
  const calls = stubFetch(true);
  await readDepthShared(555n * UNIT);
  assert.equal(calls.filter((u) => u.includes('aqua.network')).length, 11);
});
