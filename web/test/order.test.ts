import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT, fromDecimal } from '../src/lib/depth.ts';
import { clearing, unfunded } from '../src/lib/order.ts';

// 20 euros held and 15 already sealed: what the form checks is the sealed orders plus the typed amount
const held = { base: 20n * UNIT, quote: 30n * UNIT };
const warns = (amount: string) => unfunded(held, 15n * UNIT + (amount ? fromDecimal(amount) : 0n), 0n, 0n);

test('after a sent order the form holds no amount, so nothing warns about a second one', async () => {
  let amount = '15';
  await clearing(async () => {}, (next) => (amount = next));
  assert.equal(amount, '');
  assert.equal(warns(amount), false);
});

test('a typed amount the account cannot cover still warns, and a failed send keeps it', async () => {
  let amount = '15';
  await assert.rejects(clearing(() => Promise.reject(new Error('refused')), (next) => (amount = next)));
  assert.equal(amount, '15');
  assert.equal(warns(amount), true);
});
