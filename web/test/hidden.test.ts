import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode, type Stored } from '../src/lib/hidden.ts';

test('a stored order comes back as it went in, with big numbers and the salt intact', () => {
  const s: Stored = {
    contract: 'C1',
    owner: 'G1',
    id: 18_446_744_073_709_551_615n,
    round: 7n,
    side: 1,
    amount: 1_000_000_000_000n,
    limit: 11_676_600n,
    salt: Uint8Array.from({ length: 32 }, (_, i) => i * 8 + 3),
  };
  assert.deepEqual(decode(encode([s, { ...s, id: 2n }])), [s, { ...s, id: 2n }]);
  assert.deepEqual(decode(null), []);
});
