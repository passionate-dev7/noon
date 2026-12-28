import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Address, Keypair, Networks, StrKey, buildAuthorizationEntryPreimage, hash, scValToNative, xdr } from '@stellar/stellar-sdk';
import { REFUSALS, misbehaviours, refusalCode, signedFor, type Setup } from '../src/lib/mandate.ts';

const MANDATE = 'CBCHHEDSCSSJXNYCKIEXLUFB3IZOJRIDB33BBRJGORIGNN2UEZFBMKSP';
const AUCTION = 'CDFLG55R5MU4XAAT6TYMDYEY7TPSQIODJSXCTLLYRED6L2LNYVURUNOI';
const BASE = 'CC4VMTL6OLVZFVSOAATF7N7I53C7NGM72CJNZVVJO6DQZCA6KEEYKOS5';
const QUOTE = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const UNIT = 10_000_000n;

const diagnostic = (contract: string, topics: xdr.ScVal[], data: xdr.ScVal) =>
  new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: new xdr.ContractId(StrKey.decodeContract(contract)),
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
const contractError = (n: number) => xdr.ScVal.scvError(xdr.ScError.sceContract(n));
const raised = (contract: string, error: xdr.ScVal) => diagnostic(contract, [xdr.ScVal.scvSymbol('error'), error], xdr.ScVal.scvString('escalating error'));
// a refusal as the network gives it: the auction's own failure comes after the mandate's
const refusal = (n: number) => [
  diagnostic(AUCTION, [xdr.ScVal.scvSymbol('fn_call')], xdr.ScVal.scvVoid()),
  raised(MANDATE, contractError(n)),
  raised(AUCTION, xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction))),
];

test('the mandate reads its own code, 1 to 6', () => {
  for (const n of Object.keys(REFUSALS).map(Number)) assert.equal(refusalCode(refusal(n), MANDATE), n);
  assert.deepEqual(Object.keys(REFUSALS), ['1', '2', '3', '4', '5', '6']);
});

test('no code from the mandate is no code', () => {
  assert.equal(refusalCode([], MANDATE), null);
  assert.equal(refusalCode(refusal(5).filter((e) => e.event.contractId?.value.toString() !== StrKey.decodeContract(MANDATE).toString()), MANDATE), null);
  assert.equal(refusalCode([raised(MANDATE, xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction)))], MANDATE), null);
});

test('a code from another contract does not count', () => {
  assert.equal(refusalCode([raised(AUCTION, contractError(5))], MANDATE), null);
});

test('a number the mandate does not define does not count', () => {
  assert.equal(refusalCode([raised(MANDATE, contractError(7))], MANDATE), null);
});

const agent = Keypair.random();
const setup: Setup = {
  mandate: MANDATE,
  agent: agent.publicKey(),
  auction: AUCTION,
  base: BASE,
  quote: QUOTE,
  terms: { sell_cap: 100n * UNIT, bond_cap: 20n * UNIT, min_price: 10_619_938n },
  reference: 10_640_000n,
};
const until = 123_456;

test('the entry is the mandate\'s, signed by the agent as its delegate', async () => {
  const [cap] = misbehaviours(setup);
  const entry = await signedFor(MANDATE, cap.call, cap.inner, agent, until, Networks.TESTNET);
  assert.equal(entry.credentials.type, 'sorobanCredentialsAddressWithDelegates');
  const { addressCredentials, delegates } = entry.credentials.addressWithDelegates;
  assert.equal(Address.fromScAddress(addressCredentials.address).toString(), MANDATE);
  assert.equal(addressCredentials.signatureExpirationLedger, until);
  assert.equal(delegates.length, 1);
  assert.equal(Address.fromScAddress(delegates[0].address).toString(), agent.publicKey());

  // the signature is the agent's over the payload the network will rebuild
  const payload = hash(buildAuthorizationEntryPreimage(entry, until, Networks.TESTNET).toXdr());
  const signature = scValToNative(delegates[0].signature.value[0].value.find((m: any) => scValToNative(m.key) === 'signature').val);
  assert.ok(agent.verify(payload, signature));
});

test('the entry covers the order and the transfer inside it, nothing else', async () => {
  const [cap] = misbehaviours(setup);
  const entry = await signedFor(MANDATE, cap.call, cap.inner, agent, until, Networks.TESTNET);
  const root = entry.rootInvocation.function.contractFn;
  assert.equal(root.functionName.toString(), 'order');
  assert.equal(Address.fromScAddress(root.contractAddress).toString(), AUCTION);
  const [who, side, amount, limit] = root.args.map((a) => scValToNative(a));
  assert.deepEqual([who, side, amount, limit], [MANDATE, 1, 100n * UNIT + UNIT / 100n, 10_619_938n]);
  assert.equal(entry.rootInvocation.subInvocations.length, 1);
  const inner = entry.rootInvocation.subInvocations[0];
  assert.equal(inner.subInvocations.length, 0);
  const transfer = inner.function.contractFn;
  assert.equal(transfer.functionName.toString(), 'transfer');
  assert.equal(Address.fromScAddress(transfer.contractAddress).toString(), BASE);
  assert.deepEqual(transfer.args.map((a) => scValToNative(a)), [MANDATE, AUCTION, 100n * UNIT + UNIT / 100n]);
});

test('the four calls break the four terms', () => {
  const [cap, floor, buy, self] = misbehaviours(setup);
  const arg = (c: (typeof cap)['call']) => c.args.map((a) => scValToNative(a));
  assert.deepEqual(arg(cap.call).slice(1, 4), [1, 100n * UNIT + UNIT / 100n, 10_619_938n]);
  assert.deepEqual(arg(floor.call).slice(1, 4), [1, UNIT, 10_619_937n]);
  assert.equal(arg(buy.call)[1], 0);
  assert.equal(buy.inner[0].contract, QUOTE);
  assert.equal(self.call.contract, BASE);
  assert.deepEqual(arg(self.call), [MANDATE, agent.publicKey(), UNIT]);
  assert.equal(self.inner.length, 0);
});
