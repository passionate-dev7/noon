// What the mandate page signs and how it reads the answer. No network here, so it can be tested.
import { Address, Keypair, Operation, StrKey, authorizeEntry, buildWithDelegatesEntry, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { UNIT } from './depth.ts';

// the auction's Side codes: auction.ts carries them too but needs the browser to load
const BUY = 0;
const SELL = 1;

export type Terms = { sell_cap: bigint; bond_cap: bigint; min_price: bigint };
export type Used = { round: bigint; sold: bigint; bonded: bigint };
export type Mandate = {
  owner: string;
  agent: string;
  auction: string;
  base: string;
  quote: string;
  genesis: bigint;
  period_secs: bigint;
  terms: Terms;
};

/** Codes of the mandate contract, from contracts/CALLS.md. */
export const REFUSALS: Record<number, [name: string, text: string]> = {
  1: ['BadTerms', 'The terms are not valid: a cap is negative or the lowest price is not above 0.'],
  2: ['NotAllowed', 'That is not a call the agent may make. It may only place its orders in this auction.'],
  3: ['OnlySells', 'The mandate only sells euros. It never buys.'],
  4: ['BelowMinPrice', "The limit is under the owner's lowest price."],
  5: ['AboveSellCap', 'That is more euros than what is left of the cap for this round.'],
  6: ['AboveBondCap', 'That is more bond than what is left of the bond cap for this round.'],
};

/**
 * The mandate's own refusal in the diagnostic events of a failed simulation: a contract error
 * raised by that contract id, with a code the mandate defines. Anything else is not its answer.
 */
export function refusalCode(events: xdr.DiagnosticEvent[], mandate: string): number | null {
  const id = StrKey.decodeContract(mandate);
  for (const { event } of events) {
    if (!event.contractId || !event.contractId.value.every((b, i) => b === id[i])) continue;
    const { topics, data } = event.body.v0;
    for (const v of [...topics, data]) {
      if (v.type !== 'scvError' || v.error.type !== 'sceContract') continue;
      if (v.error.contractCode in REFUSALS) return v.error.contractCode;
    }
  }
  return null;
}

export type Call = { contract: string; fn: string; args: xdr.ScVal[] };

const invocation = (c: Call, inner: Call[] = []): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(c.contract).toScAddress(), functionName: c.fn, args: c.args }),
    ),
    subInvocations: inner.map((i) => invocation(i)),
  });

/** The mandate's entry for a call and the transfer inside it, in the shape a simulation would record. */
const unsigned = (mandate: string, call: Call, inner: Call[]) =>
  new xdr.SorobanAuthorizationEntry({
    rootInvocation: invocation(call, inner),
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address: new Address(mandate).toScAddress(),
        nonce: crypto.getRandomValues(new BigInt64Array(1))[0],
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
  });

/** The agent signs for the mandate as its delegate (CAP-71). Takes the entry a simulation recorded. */
export const delegated = (entry: xdr.SorobanAuthorizationEntry, agent: Keypair, until: number, passphrase: string) =>
  authorizeEntry(buildWithDelegatesEntry({ entry, validUntilLedgerSeq: until, delegates: [{ address: agent.publicKey() }] }), agent, until, passphrase, agent.publicKey());

/** The same, built by hand: a simulation of an order in the wrong phase fails before it records anything. */
export const signedFor = (mandate: string, call: Call, inner: Call[], agent: Keypair, until: number, passphrase: string) =>
  delegated(unsigned(mandate, call, inner), agent, until, passphrase);

export const callOp = (call: Call, auth: xdr.SorobanAuthorizationEntry[] = []) =>
  Operation.invokeContractFunction({ contract: call.contract, function: call.fn, args: call.args, auth });

export type Setup = {
  mandate: string;
  agent: string;
  auction: string;
  base: string;
  quote: string;
  terms: Terms;
  /** a limit that the auction would take now, in quote per base times 10^7 */
  reference: bigint;
};
export type Misbehaviour = { key: 'cap' | 'floor' | 'buy' | 'self'; label: string; call: Call; inner: Call[] };

const addr = (a: string) => new Address(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
const order = (s: Setup, side: number, amount: bigint, limit: bigint): Call => ({
  contract: s.auction,
  fn: 'order',
  args: [addr(s.mandate), nativeToScVal(side, { type: 'u32' }), i128(amount), i128(limit), nativeToScVal(crypto.getRandomValues(new BigUint64Array(1))[0], { type: 'u64' })],
});
const transfer = (token: string, from: string, to: string, amount: bigint): Call => ({ contract: token, fn: 'transfer', args: [addr(from), addr(to), i128(amount)] });

/** The four calls the owner's terms forbid. Each carries the transfer the auction would make inside it. */
export function misbehaviours(s: Setup): Misbehaviour[] {
  const sale = (amount: bigint, limit: bigint) => ({ call: order(s, SELL, amount, limit), inner: [transfer(s.base, s.mandate, s.auction, amount)] });
  return [
    { key: 'cap', label: 'Sell 100.01 euros', ...sale(s.terms.sell_cap + UNIT / 100n, s.terms.min_price) },
    { key: 'floor', label: "Sell under the owner's lowest price", ...sale(UNIT, s.terms.min_price - 1n) },
    {
      key: 'buy',
      label: 'Buy euros',
      call: order(s, BUY, UNIT, s.reference),
      inner: [transfer(s.quote, s.mandate, s.auction, (UNIT * s.reference + UNIT - 1n) / UNIT)],
    },
    { key: 'self', label: 'Send itself 1 euro', call: transfer(s.base, s.mandate, s.agent, UNIT), inner: [] },
  ];
}

export const termsValue = (t: Terms) =>
  nativeToScVal(t, { type: { sell_cap: ['symbol', 'i128'], bond_cap: ['symbol', 'i128'], min_price: ['symbol', 'i128'] } });

/** Creates the mandate from code that is already on the network. */
export const createMandate = (wasmHash: string, owner: string, agent: string, auction: string, terms: Terms) =>
  Operation.createCustomContract({
    address: new Address(owner),
    wasmHash: Uint8Array.from(wasmHash.match(/../g)!, (h) => parseInt(h, 16)),
    constructorArgs: [addr(owner), addr(agent), addr(auction), termsValue(terms)],
  });
