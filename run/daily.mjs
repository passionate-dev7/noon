#!/usr/bin/env node
// The daily auction on testnet. Its price is set at 12:00 UTC.
//
//   node run/daily.mjs deploy   deploy a new one from the recorded wasm, record it in deployments/testnet.json
//   node run/daily.mjs round    play its running round: an agent seals 1,000 euros now, opens the order
//                               after the cutoff, two makers compete, everyone claims after noon
//
// A round takes until noon. Its keys and progress are in .stellar/, so run the command again
// to go on after a stop. Needs `npm install` in web/. Every account is made by this script.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { U, address, call, delegated, i128, match, record, sdk, sellBack, send, sleep, termsValue, trader, u, view } from "./net.mjs";
import { sealHash } from "./seal.mjs";

const { Address, Keypair, Operation } = sdk;
const root = new URL("../", import.meta.url);
const OUT = new URL("deployments/testnet.json", root);
const DAY = 86_400;
const REVEAL = 1_800;
const IMBALANCE = 3_600;
const NOON = DAY / 2;
const BUY = 0;
const SELL = 1;
const now = () => Math.floor(Date.now() / 1000);
const save = (change) => {
  const file = JSON.parse(readFileSync(OUT));
  change(file);
  writeFileSync(OUT, JSON.stringify(file, null, 2) + "\n");
};

/** Mainnet, read only: USDC per euro for 100 EURC, rounded to 0.0001. */
async function mainnetRate() {
  const res = await fetch(record.start_price_source.request, { signal: AbortSignal.timeout(30_000) });
  const paths = (await res.json())._embedded.records;
  const rate = BigInt(Math.round(Math.max(...paths.map((p) => Number(p.destination_amount))) * 100)) * 1000n;
  if (rate < 5_000_000n || rate > 20_000_000n) throw new Error(`implausible rate ${rate}`);
  return rate;
}

async function deploy() {
  const deployer = await trader("1", "1");
  const price = await mainnetRate();
  const asked = new Date().toISOString().slice(0, 19) + "Z";
  // The round starts at the close time of the ledger that takes the deployment, which is
  // only known afterwards. Aim a few seconds ahead and try again until noon is exact.
  for (let ahead = 6, attempt = 1; attempt <= 20; attempt++) {
    const start = now() + ahead;
    const order = ((NOON - (start % DAY) + DAY) % DAY) - REVEAL - IMBALANCE;
    if (order < 3_600 || order + REVEAL + IMBALANCE > DAY) throw new Error("too close to noon UTC, deploy after 12:00");
    const made = await send(
      deployer,
      Operation.createCustomContract({
        address: new Address(deployer.publicKey()),
        wasmHash: Buffer.from(record.wasm_hash, "hex"),
        constructorArgs: [
          address(record.base.sac), address(record.quote.sac),
          u(BigInt(DAY), "u64"), u(BigInt(order), "u64"), u(BigInt(REVEAL), "u64"), u(BigInt(IMBALANCE), "u64"),
          i128(price), u(1, "u32"),
        ],
      }),
    );
    const { genesis } = await view(deployer, made.value, "config");
    const off = Number(genesis) - start;
    console.log(`  ${made.value} opened ${off} s from the aim`);
    ahead += off;
    if (off !== 0) continue;
    save((file) => {
      file.daily = {
        id: made.value, deploy_tx: made.hash, period_secs: DAY, order_secs: order, reveal_secs: REVEAL,
        imbalance_secs: IMBALANCE, start_price: String(price), tick_bps: 1,
        start_price_read_at: asked,
      };
      file.steps.push({ step: "deploy the daily auction with its price at 12:00 UTC", hash: made.hash });
      delete file.daily_run;
    });
    console.log(`daily auction ${made.value}: price at noon UTC, start price ${price}`);
    return;
  }
  throw new Error("no deployment landed on the second it aimed for, run it again");
}

async function round() {
  const auction = record.daily.id;
  const dir = new URL(`.stellar/daily-${auction}/`, root);
  const path = new URL("state.json", dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const state = existsSync(path) ? JSON.parse(readFileSync(path)) : { keys: {}, done: {}, steps: [] };
  const keep = () => writeFileSync(path, JSON.stringify(state), { mode: 0o600 });
  /** Run a step one time, also across restarts. */
  const once = async (label, run) => {
    if (!state.done[label]) {
      const { hash, value } = await run();
      state.done[label] = { hash, value: value === undefined ? null : JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v))) };
      if (hash) state.steps.push({ step: label, hash });
      keep();
      console.log(`${new Date().toISOString().slice(0, 19)}Z  ${label}  ${hash ?? ""}`);
    }
    return state.done[label].value;
  };
  const actor = async (name, euros, dollars) => {
    if (!state.keys[name]) {
      state.keys[name] = (await trader(euros, dollars)).secret();
      keep();
    }
    return Keypair.fromSecret(state.keys[name]);
  };
  const owner = await actor("owner", "1000", "20");
  const agent = await actor("agent", "1", "1");
  const importer = await actor("importer", "1", "325");
  const makerA = await actor("makerA", "1", "750");
  const makerB = await actor("makerB", "1", "430");

  const { round, reference, order_ends_at } = await view(owner, auction, "market");
  if (!state.round) {
    if (Number(order_ends_at) - now() < 600) throw new Error("the ORDER phase is nearly over, run it in the next round");
    Object.assign(state, { round: String(round), reference: String(reference), ends: Number(order_ends_at), salt: randomBytes(32).toString("hex") });
    keep();
  }
  const ref = BigInt(state.reference);
  const limit = (bps) => ref + (ref * BigInt(bps)) / 10_000n;
  const until = async (time, what) => {
    if (now() < time) console.log(`waiting until ${new Date(time * 1000).toISOString().slice(0, 19)}Z: ${what}`);
    while (now() < time) await sleep(Math.min(60, time - now()) * 1000);
  };

  const size = 1_000n * U;
  const terms = { sell_cap: size, bond_cap: 20n * U, min_price: limit(-20) };
  const code = JSON.parse(readFileSync(new URL("deployments/mandate.json", root))).wasm_hash;
  const mandate = await once("the owner opens a mandate for the daily auction", () =>
    send(owner, Operation.createCustomContract({
      address: new Address(owner.publicKey()),
      wasmHash: Buffer.from(code, "hex"),
      constructorArgs: [address(owner.publicKey()), address(agent.publicKey()), address(auction), termsValue(terms)],
    })),
  );
  const put = (asset, amount) => send(owner, call(asset, "transfer", address(owner.publicKey()), address(mandate), i128(amount)));
  await once("the owner puts in 1,000 TESTEUR", () => put(record.base.sac, size));
  await once("the owner puts in 20 USDC for the bond", () => put(record.quote.sac, 20n * U));

  const act = async (fn, ...args) => send(agent, await delegated(agent, call(auction, fn, address(mandate), ...args)));
  const buy = (key, euros, bps) => send(key, call(auction, "order", address(key.publicKey()), u(BUY, "u32"), i128(euros * U), i128(limit(bps)), u(1n, "u64")));
  const hash = sealHash(auction, mandate, BigInt(state.round), SELL, size, limit(-20), state.salt);
  const bond = (size * ref * 100n + U * 10_000n - 1n) / (U * 10_000n);
  await once("the agent seals the sale of 1,000 euros", () => act("seal", u(BigInt(state.round), "u64"), u(Buffer.from(hash, "hex"), "bytes"), i128(bond), u(1n, "u64")));
  await once("an importer buys 300 euros openly", () => buy(importer, 300n, 10));

  await until(state.ends + 5, "sealed orders open");
  await once("the agent opens the sale after the cutoff", () => act("reveal", u(1n, "u64"), u(SELL, "u32"), i128(size), i128(limit(-20)), u(Buffer.from(state.salt, "hex"), "bytes")));
  await until(state.ends + REVEAL + 5, "makers bid");
  await once("maker A buys up to 700 euros", () => buy(makerA, 700n, -6));
  await once("maker B buys up to 400 euros", () => buy(makerB, 400n, -2));
  await until(state.ends + REVEAL + IMBALANCE + 5, "the price is set");
  const result = await once(`clear round ${state.round}, anyone may call`, () => send(makerA, call(auction, "clear", u(BigInt(state.round), "u64"))));
  match(result.matched, size, "matched");
  for (const [name, who] of [["the mandate", mandate], ["the importer", importer.publicKey()], ["maker A", makerA.publicKey()], ["maker B", makerB.publicKey()]])
    await once(`claim for ${name}`, () => send(makerA, call(auction, "claim", address(who), u(1n, "u64"))));
  await once("the owner takes the dollars out", async () =>
    send(owner, call(mandate, "withdraw", address(record.quote.sac), address(owner.publicKey()), i128(await view(owner, record.quote.sac, "balance", address(mandate))))),
  );
  save((file) => {
    file.daily_run = { auction, mandate, run_at: new Date().toISOString().slice(0, 19) + "Z", clearing_price: result.price, steps: state.steps };
  });
  console.log(`one price for everyone: ${result.price}. daily_run written to deployments/testnet.json`);
  for (const key of [owner, agent, importer, makerA, makerB]) await once(`test dollars back for XLM, ${key.publicKey().slice(0, 6)}`, async () => ({ hash: (await sellBack(key)) ?? null }));
}

const mode = { deploy, round }[process.argv[2]];
if (!mode) {
  console.error("usage: node run/daily.mjs deploy | round");
  process.exit(2);
}
await mode();
