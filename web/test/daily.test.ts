import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateName } from '../../run/daily-state.mjs';

test('a finished round does not stop the next one from being played', () => {
  const first = { round: '0' };
  assert.equal(stateName(null, 2n), 'state-2.json');
  assert.equal(stateName(first, 2n), 'state-2.json');
});

test('a round saved in the first file is still resumed from it', () => {
  assert.equal(stateName({ round: '0' }, 0n), 'state.json');
});
