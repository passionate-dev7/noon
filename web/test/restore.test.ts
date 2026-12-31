import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { encode, restorable, type Stored } from '../src/lib/hidden.ts';
import { sealHash } from '../src/lib/seal.ts';

const contract = StrKey.encodeContract(Buffer.alloc(32, 1));
const owner = Keypair.random().publicKey();
const order: Stored = { contract, owner, id: 9n, round: 3n, side: 1, amount: 10_000_000_000n, limit: 10_600_000n, salt: new Uint8Array(32).fill(7) };
const chain = async () => ({ hash: sealHash(contract, owner, order) });

test('a backup that matches the seal on chain comes back whole', async () => {
  assert.deepEqual(await restorable(encode([order]), contract, owner, chain), [order]);
});

test('a backup of another size is refused, or its reveal would fail and lose the bond', async () => {
  await assert.rejects(restorable(encode([{ ...order, amount: order.amount + 1n }]), contract, owner, chain), /does not match/);
});

test('another account, another auction and a file that is not a backup are refused', async () => {
  await assert.rejects(restorable(encode([order]), contract, Keypair.random().publicKey(), chain), /another account or auction/);
  await assert.rejects(restorable(encode([{ ...order, contract: 'C2' }]), contract, owner, chain), /another account or auction/);
  for (const bad of ['', 'hello', '{}', '[{"id":"1"}]']) await assert.rejects(restorable(bad, contract, owner, chain), /not a Noon backup/);
});

test('an order that is already open has nothing to restore', async () => {
  await assert.rejects(restorable(encode([order]), contract, owner, async () => null), /already opened/);
});
