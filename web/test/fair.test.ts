import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fairUsdc } from '../src/components/fair.ts';
import { UNIT, lossAgainst } from '../src/lib/depth.ts';

test('fair figure is what the small-order rate gives for the size, never typed in', () => {
  const size = 100_000n * UNIT;
  const probeOut = 1_063_410_000n; // 106.341 USDC for the 100 euro probe
  const out = 994_595_900_000n; // 99,459.59 USDC for the 100,000 euros
  const loss = lossAgainst(out, size, probeOut);
  assert.ok(Math.abs(fairUsdc(out, loss) - 106_341) < 1);
  assert.ok(fairUsdc(out, loss) > Number(out) / 1e7);
});
