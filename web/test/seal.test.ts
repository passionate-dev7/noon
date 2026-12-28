import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bondFor, sealHash } from '../src/lib/seal.ts';
import { sealHash as commandLine } from '../../run/seal.mjs';

// contracts/auction/src/test/sealed.rs opens a seal made from this same file
const recorded = readFileSync(new URL('../../contracts/auction/src/test/seal.hash', import.meta.url), 'utf8').trim();

test('the browser hashes a hidden order as the contract does', () => {
  const made = sealHash('CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK', 'CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW', {
    round: 0n,
    side: 1,
    amount: 1_000_000_000_000n,
    limit: 11_676_600n,
    salt: new Uint8Array(32).fill(7),
  });
  assert.equal(Buffer.from(made).toString('hex'), recorded);
});

test('an account address is hashed as the command line does', () => {
  const args = ['CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'] as const;
  const made = sealHash(...args, { round: 9n, side: 0, amount: 10_000_001n, limit: 1n, salt: new Uint8Array(32).fill(255) });
  assert.equal(Buffer.from(made).toString('hex'), commandLine(...args, 9, 0, 10_000_001, 1, 'ff'.repeat(32)));
});

test('the bond is 1% of the size at a 1 bp tick, rounded up', () => {
  assert.equal(bondFor(11_700_000n, 1, 1_000_000_000_000n), 11_700_000_000n);
  assert.equal(bondFor(11_700_000n, 16, 10_000_000n), 1_872_000n);
  assert.equal(bondFor(11_700_000n, 1, 10_000_001n), 117_001n);
});
