import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { roundDay } from '../src/lib/day.ts';

test('a round is named by the UTC day its price is set, not by its number', () => {
  const { daily, daily_run } = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
  // the deployed daily auction opened on 2026-12-28 at 13:05:46 UTC
  const config = { genesis: 1798463146n, period_secs: 86400n, order_secs: BigInt(daily.order_secs), reveal_secs: 1800n, imbalance_secs: 3600n };
  assert.equal(roundDay(config, 0n), '29 Dec');
  assert.equal(daily_run.run_at.slice(0, 10), '2026-12-29');
  assert.equal(roundDay(config, 2n), '31 Dec');
  assert.equal(roundDay(config, 4n), '2 Jan');
});
