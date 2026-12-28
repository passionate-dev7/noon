#!/usr/bin/env node
// An agent that may only sell. An owner puts test euros into a mandate account on testnet
// and names an agent key. The agent seals, opens and claims a sale in the short auction
// with its own signature, and every call outside the owner's terms is refused by the
// contract. Writes deployments/mandate.json. Takes about five minutes.
//
//   cd web && npm install && cd .. && node run/mandate.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { U, i128, passphrase, record, sdk, send, server, sleep, trader, u } from "./net.mjs";
import { sealHash } from "./seal.mjs";

const { Address, Contract, Operation, TransactionBuilder, authorizeEntry, buildWithDelegatesEntry, nativeToScVal, rpc, scValToNative, xdr } = sdk;
const root = new URL("../", import.meta.url);
const OUT = new URL("deployments/mandate.json", root);
const WASM = new URL("target/wasm32v1-none/release/mandate.wasm", root);
const auction = record.short.id;
const SELL = 1;
const BUY = 0;
const SIZE = 100n * U;
const steps = [];
const address = (a) => new Address(a).toScVal();
const say = (label, hash) => {
  steps.push({ step: label, hash });
  console.log(`  ${label.padEnd(66)} ${hash}`);
};
const match = (got, want, what) => {
  if (String(got) !== String(want)) throw new Error(`${what}: got ${got}, want ${want}`);
};
const call = (contract, fn, ...args) => new Contract(contract).call(fn, ...args);

async function build(key, operation) {
  const source = await server.getAccount(key.publicKey());
  return new TransactionBuilder(source, { fee: "1000000", networkPassphrase: passphrase }).addOperation(operation).setTimeout(60).build();
}

async function view(contract, fn, ...args) {
  const sim = await server.simulateTransaction(await build(owner, call(contract, fn, ...args)));
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`${fn}: ${sim.error}`);
  return scValToNative(sim.result.retval);
}

/** The operation with the mandate's authorization in it, signed by `key` as its delegate (CAP-71). */
async function delegated(key, operation, simulated) {
  const plain = await build(key, operation);
  const sim = simulated ?? (await server.simulateTransaction(plain));
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error);
  // about a minute: an unused signature can be sent by whoever saw it
  const until = sim.latestLedger + 12;
  const auth = await Promise.all(
    sim.result.auth.map((entry) =>
      authorizeEntry(
        buildWithDelegatesEntry({ entry, validUntilLedgerSeq: until, delegates: [{ address: key.publicKey() }] }),
        key,
        until,
        passphrase,
        key.publicKey(),
      ),
    ),
  );
  return Operation.invokeHostFunction({ func: plain.operations[0].func, auth });
}

const code = (n) => `Error(Contract, #${n})`;

/** The mandate refuses it: the network's simulation checks the signed authorization. */
async function refused(label, error, operation) {
  const sim = await server.simulateTransaction(await build(agent, await delegated(agent, operation)));
  if (rpc.Api.isSimulationSuccess(sim)) throw new Error(`${label}: expected a refusal`);
  const from = sim.events.map((e) => e.event ?? e).filter((e) => JSON.stringify(e, (_, v) => (typeof v === "bigint" ? String(v) : v)).includes(`"error":{"contract":${error}}`));
  if (!from.some((e) => JSON.stringify(e.contract_id ?? e.contractId ?? e).includes(mandate))) throw new Error(`${label}: ${sim.error}`);
  steps.push({ step: label, refused: code(error) });
  console.log(`  ${label.padEnd(66)} refused, ${code(error)}`);
}

/** The same refusal as a failed transaction on the ledger, which anyone can look up. */
async function refusedOnLedger(label, operation) {
  const plain = await build(agent, operation);
  const sim = await server.simulateTransaction(plain);
  const signed = await delegated(agent, operation, sim);
  // a simulation that ends in a refusal gives no footprint, so add what the check reads
  const data = sim.transactionData;
  const reads = [
    xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: agent.xdrAccountId() })),
    xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash })),
  ];
  const writes = [new Contract(mandate).getFootprint()];
  const id = (key) => Buffer.from(key.toXdr()).toString("base64");
  const added = new Set([...reads, ...writes].map(id));
  const others = (keys) => keys.filter((key) => !added.has(id(key)));
  data.setFootprint([...others(data.getReadOnly()), ...reads], [...others(data.getReadWrite()), ...writes]);
  const { resources } = data.build();
  data.setResources(resources.instructions * 3, resources.diskReadBytes + 5000, resources.writeBytes + 5000).setResourceFee(5_000_000n);
  const source = await server.getAccount(agent.publicKey());
  const tx = new TransactionBuilder(source, { fee: "6000000", networkPassphrase: passphrase, sorobanData: data.build() }).addOperation(signed).setTimeout(60).build();
  tx.sign(agent);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`${label}: send ${sent.status}`);
  const done = await server.pollTransaction(sent.hash, { attempts: 60 });
  match(done.status, "FAILED", label);
  steps.push({ step: label, failed_tx: sent.hash });
  console.log(`  ${label.padEnd(66)} failed on the ledger, ${sent.hash}`);
}

async function phase(want, spare = 0) {
  for (;;) {
    const market = await view(auction, "market");
    const now = Math.floor(Date.now() / 1000);
    const ends = { 0: market.order_ends_at, 3: market.reveal_ends_at, 1: market.imbalance_ends_at, 2: market.round_ends_at }[market.phase];
    if (market.phase === want && Number(ends) - now > spare) return market;
    await sleep(3000);
  }
}

console.log("== an owner, an agent and a maker, fresh from friendbot");
let [owner, agent, maker] = await Promise.all([trader("150", "25"), trader("1", "1"), trader("1", "120")]);
let hash;
if (existsSync(WASM)) {
  const wasm = readFileSync(WASM);
  hash = createHash("sha256").update(wasm).digest();
  await send(owner, Operation.uploadContractWasm({ wasm }));
} else {
  // no local build: the recorded code is on testnet already
  hash = Buffer.from(JSON.parse(readFileSync(OUT)).wasm_hash, "hex");
}

console.log("== the mandate: 100 euros a round, only here, never under the limit");
const start = await view(auction, "market");
const floor = start.reference - (start.reference * 20n) / 10_000n;
const terms = { sell_cap: SIZE, bond_cap: 20n * U, min_price: floor };
const termsVal = nativeToScVal(terms, {
  type: { sell_cap: ["symbol", "i128"], bond_cap: ["symbol", "i128"], min_price: ["symbol", "i128"] },
});
const made = await send(
  owner,
  Operation.createCustomContract({
    address: new Address(owner.publicKey()),
    wasmHash: hash,
    constructorArgs: [address(owner.publicKey()), address(agent.publicKey()), address(auction), termsVal],
  }),
);
const mandate = made.value;
say(`the owner opens mandate ${mandate}`, made.hash);
const pay = (key, asset, to, amount) => send(key, call(asset, "transfer", address(key.publicKey()), address(to), i128(amount)));
say("the owner puts in 150 TESTEUR", (await pay(owner, record.base.sac, mandate, 150n * U)).hash);
// 1% of the size in a normal round, up to 16% after twelve without a large trade
say("the owner puts in 20 USDC for the bond", (await pay(owner, record.quote.sac, mandate, 20n * U)).hash);

const act = async (fn, ...args) => send(agent, await delegated(agent, call(auction, fn, address(mandate), ...args)));
const order = (side, amount, limit) => call(auction, "order", address(mandate), u(side, "u32"), i128(amount), i128(limit), u(99n, "u64"));

console.log("== a round opens: what the agent cannot do");
const market = await phase(0, 60);
const reference = market.reference;
const bond = (SIZE * reference * 100n * BigInt(market.tick_bps) + U * 10_000n - 1n) / (U * 10_000n);
await refused("the agent tries to sell 100.0000001 euros", 5, order(SELL, SIZE + 1n, reference));
await refusedOnLedger("the agent sends that order anyway", order(SELL, SIZE + 1n, reference));
await refused("the agent tries to sell under the owner's limit", 4, order(SELL, SIZE, floor - 1n));
await refused("the agent tries to buy", 3, order(BUY, U, reference));
await refused("the agent tries to pay itself 1 TESTEUR", 2, call(record.base.sac, "transfer", address(mandate), address(agent.publicKey()), i128(U)));

console.log("== the agent sells the owner's euros, sealed");
const salt = randomBytes(32);
const sealed = Buffer.from(sealHash(auction, mandate, market.round, SELL, SIZE, floor, salt.toString("hex")), "hex");
say("the agent seals the sale of 100 euros", (await act("seal", u(market.round, "u64"), u(sealed, "bytes"), i128(bond), u(1n, "u64"))).hash);
await phase(3, 15);
say("the agent opens it in the reveal window", (await act("reveal", u(1n, "u64"), u(SELL, "u32"), i128(SIZE), i128(floor), u(salt, "bytes"))).hash);
const used = await view(mandate, "used");
match(used.sold, SIZE, "cap used");
await phase(1, 10);
const bid = reference - (reference * 5n) / 10_000n;
say("a maker buys 100 euros", (await send(maker, call(auction, "order", address(maker.publicKey()), u(BUY, "u32"), i128(SIZE), i128(bid), u(1n, "u64")))).hash);
await phase(2);
const before = await view(record.quote.sac, "balance", address(mandate));
const claim = await send(maker, call(auction, "claim", address(mandate), u(1n, "u64")));
say("anyone claims for the mandate, the dollars land in it", claim.hash);
match(claim.value.filled, SIZE, "filled");
const after = await view(record.quote.sac, "balance", address(mandate));
match(after - before, claim.value.quote, "dollars received");
const out = await send(owner, call(mandate, "withdraw", address(record.quote.sac), address(owner.publicKey()), i128(after)));
say("the owner takes the dollars out", out.hash);
match(await view(record.quote.sac, "balance", address(mandate)), 0, "dollars left");

const text = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));
writeFileSync(
  OUT,
  JSON.stringify(
    {
      network: "testnet",
      run_at: new Date().toISOString().slice(0, 19) + "Z",
      wasm_hash: hash.toString("hex"),
      mandate,
      owner: owner.publicKey(),
      agent: agent.publicKey(),
      auction,
      round: String(market.round),
      terms: text(terms),
      sold: String(claim.value.filled),
      received: String(claim.value.quote),
      steps,
    },
    null,
    2,
  ) + "\n",
);
console.log(`\n${Number(claim.value.filled) / 1e7} euros sold for ${Number(claim.value.quote) / 1e7} USDC by an agent that never held them`);
console.log("deployments/mandate.json written");
