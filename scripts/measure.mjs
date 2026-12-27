#!/usr/bin/env node
// What clear costs on testnet with 2 orders and with 500. Deploys two fresh
// auctions from the recorded wasm, fills them, clears them and writes
// deployments/measure.json. Accounts are made for the run; their keys stay in
// memory. Takes about ten minutes.
//
//   cd web && npm install && cd .. && node scripts/measure.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const sdk = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { Address, Asset, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, scValToNative, rpc, Horizon } = sdk;

const record = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url)));
const server = new rpc.Server(record.rpc);
const horizon = new Horizon.Server(record.horizon);
const passphrase = record.passphrase;
const EUR = new Asset(record.base.code, record.base.issuer);
const USDC = new Asset(record.quote.code, record.quote.issuer);
const U = 10_000_000n;
const TRADERS = 20;
const EACH = Number(process.env.EACH ?? 25); // orders per trader
const ORDER_SECS = 600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const i128 = (n) => nativeToScVal(n, { type: "i128" });
const u = (n, type) => nativeToScVal(n, { type });

async function account() {
  const key = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${key.publicKey()}`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`friendbot ${res.status}`);
  return key;
}

/** Simulate, sign, send and wait. Retries the transient answers of a public RPC. */
async function send(key, operation) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const source = await server.getAccount(key.publicKey());
      const built = new TransactionBuilder(source, { fee: "1000000", networkPassphrase: passphrase })
        .addOperation(operation)
        .setTimeout(60)
        .build();
      const tx = await server.prepareTransaction(built);
      tx.sign(key);
      const sent = await server.sendTransaction(tx);
      if (sent.status !== "PENDING") throw new Error(`send ${sent.status}`);
      const done = await server.pollTransaction(sent.hash, { attempts: 60 });
      if (done.status !== "SUCCESS") throw new Error(`${sent.hash} ${done.status}`);
      return { hash: sent.hash, value: done.returnValue && scValToNative(done.returnValue) };
    } catch (error) {
      last = error;
      await sleep(3000);
    }
  }
  throw last;
}

async function trader() {
  const key = await account();
  const source = await horizon.loadAccount(key.publicKey());
  const buy = (asset) =>
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "100",
      destination: key.publicKey(),
      destAsset: asset,
      destAmount: "20",
    });
  const tx = new TransactionBuilder(source, { fee: "10000", networkPassphrase: passphrase })
    .addOperation(Operation.changeTrust({ asset: EUR }))
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(buy(EUR))
    .addOperation(buy(USDC))
    .setTimeout(60)
    .build();
  tx.sign(key);
  await horizon.submitTransaction(tx);
  return key;
}

async function deploy(deployer) {
  const s = record.short;
  const { value } = await send(
    deployer,
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: Buffer.from(record.wasm_hash, "hex"),
      constructorArgs: [
        new Address(record.base.sac).toScVal(),
        new Address(record.quote.sac).toScVal(),
        u(3600n, "u64"),
        u(BigInt(ORDER_SECS), "u64"),
        u(10n, "u64"),
        i128(BigInt(s.start_price)),
        u(1, "u32"),
      ],
    }),
  );
  return value;
}

/** Order n of a trader: buys and sells in turn, one coin, limits up to 20 ticks across the reference. */
function order(auction, key, n) {
  const reference = BigInt(record.short.start_price);
  const buy = n % 2 === 0;
  const k = BigInt((n * 7) % 21) * (buy ? 1n : -1n);
  return new Contract(auction).call(
    "order",
    new Address(key.publicKey()).toScVal(),
    u(buy ? 0 : 1, "u32"),
    i128(U),
    i128(reference + (reference * k) / 10_000n),
    u(BigInt(n + 1), "u64"),
  );
}

async function cost(hash) {
  const body = { jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash, xdrFormat: "json" } };
  const res = await fetch(record.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const { result } = await res.json();
  const r = result.envelopeJson.tx.tx.ext.v1.resources;
  const paid = await horizon.transactions().transaction(hash).call();
  return {
    instructions: r.instructions,
    read_only_entries: r.footprint.read_only.length,
    written_entries: r.footprint.read_write.length,
    write_bytes: r.write_bytes,
    fee_charged_stroops: String(paid.fee_charged),
  };
}

const deployer = await account();
const traders = await Promise.all(Array.from({ length: TRADERS }, trader));
console.log(`${TRADERS} traders funded`);

const runs = [];
for (const [name, plan] of [["2", [[0, 0], [1, 1]]], ["all", null]]) {
  const auction = await deploy(deployer);
  const started = Date.now();
  let placed = 0;
  if (plan) {
    for (const [t, n] of plan) {
      await send(traders[t], order(auction, traders[t], n));
      placed++;
    }
  } else {
    // one transaction per account per ledger, so the accounts run side by side
    await Promise.all(
      traders.map(async (key, t) => {
        for (let n = 0; n < EACH; n++) {
          await send(key, order(auction, key, n + (t % 2)));
          if (++placed % 100 === 0) console.log(`  ${placed} orders`);
        }
      }),
    );
  }
  console.log(`${auction}: ${placed} orders in ${Math.round((Date.now() - started) / 1000)}s, waiting to clear`);
  await sleep(Math.max(0, started + (ORDER_SECS + 20) * 1000 - Date.now()));
  const { hash, value } = await send(deployer, new Contract(auction).call("clear", u(0n, "u64")));
  const run = { orders: placed, auction, clear_tx: hash, matched: String(value.matched), ...(await cost(hash)) };
  console.log(run);
  runs.push(run);
}

const out = new URL("../deployments/measure.json", import.meta.url);
writeFileSync(out, JSON.stringify({ wasm_hash: record.wasm_hash, measured_at: new Date().toISOString(), runs }, null, 2) + "\n");
console.log(`wrote ${out.pathname}`);
