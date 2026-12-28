import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PHASES, clock, phaseAt } from '../src/lib/day.ts';

test('the phase changes at the minute the page names', () => {
  assert.deepEqual([0, 10.49, 10.5, 10.99, 11, 11.99, 12, 13, 13.1, 23.9].map(phaseAt), [0, 0, 1, 1, 2, 2, 3, 3, 0, 0]);
  assert.equal(clock(10.5), '10:30');
  assert.equal(clock(PHASES[0].from), '13:05');
  assert.equal(clock(24), '00:00');
});

test('the lengths are the ones the daily contract was deployed with', () => {
  const { daily } = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
  const hours = (a: number, b: number) => Math.round(((PHASES[b].from - PHASES[a].from + 24) % 24) * 60);
  assert.equal(hours(0, 1), Math.round(daily.order_secs / 60) + 1);
  assert.equal(hours(1, 2), daily.reveal_secs / 60);
  assert.equal(hours(2, 3), daily.imbalance_secs / 60);
});
