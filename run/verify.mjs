#!/usr/bin/env node
// Read-only check of deployments/ against the network. No keys, no dependencies
// (Node 22). Exit 1 on any mismatch. testnet.json is the current contract,
// testnet-v1.json the one before sealed orders.
//
// For each recorded round it reads the orders' signed arguments from the chain,
// works out the price and every fill again with its own code, and compares the
// result with what the claim transactions actually moved. A sealed order must hash
// to its seal, and the bond of one that never opened must still be in the contract.
// The auctions are public, so later orders of anyone may sit there beside it.
// mandate.json is a sale made by an agent from an account it cannot empty.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { sealHash, strkey, u32 } from "./seal.mjs";

const root = new URL("..", import.meta.url);
const read = (file) => JSON.parse(readFileSync(new URL(`deployments/${file}`, root)));
let record = read("testnet.json");
const { rpc: RPC, horizon: HORIZON } = record;
const SCALE = 10_000_000n;

let failed = 0;
function check(ok, label, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res.json();
}

async function ledgerEntry(key) {
  const out = await getJson(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getLedgerEntries",
      params: { keys: [key], xdrFormat: "json" },
    }),
  });
  if (out.error) throw new Error(JSON.stringify(out.error));
  return out.result.entries?.[0]?.dataJson.contract_data.val ?? null;
}

// LedgerKey for a contract instance: contract data, contract address, instance key, persistent.
const instanceKey = (id) => Buffer.concat([u32(6), u32(1), strkey(id), u32(20), u32(1)]).toString("base64");
// The same for what a contract holds of a token: key ["Balance", holder].
const balanceKey = (token, holder) =>
  Buffer.concat([
    u32(6), u32(1), strkey(token), u32(16), u32(1), u32(2),
    u32(15), u32(7), Buffer.from("Balance\0"), u32(18), u32(1), strkey(holder), u32(1),
  ]).toString("base64");

// The argument types an order or a seal uses.
function scVal(base64) {
  const b = Buffer.from(base64, "base64");
  const type = b.readUInt32BE(0);
  if (type === 3) return BigInt(b.readUInt32BE(4));
  if (type === 5) return b.readBigUInt64BE(4);
  if (type === 10) return (b.readBigInt64BE(4) << 64n) + b.readBigUInt64BE(12);
  if (type === 13) return b.subarray(8, 8 + b.readUInt32BE(4)).toString("hex");
  if (type === 15) return b.subarray(8, 8 + b.readUInt32BE(4)).toString();
  return null;
}

const stroops = (s) => BigInt(s.replace(".", ""));
const ceil = (a, b) => (a + b - 1n) / b;

/** The clearing rule, written again from contracts/CALLS.md. */
function clear(orders, reference) {
  const price = (k) => reference + (reference * BigInt(k)) / 10_000n;
  const sum = (list) => list.reduce((t, o) => t + o.amount, 0n);
  // the grid step a limit sits on: a buy at or below its limit, a sell at or above
  const level = (buy, limit) => {
    for (let k = buy ? 50 : -50; k >= -50 && k <= 50; k += buy ? -1 : 1)
      if (buy ? price(k) <= limit : price(k) >= limit) return k;
    throw new Error("limit outside the window");
  };
  const accepts = (o, p) => (o.buy ? o.counts >= p : o.counts <= p);
  const side = (list, buy, p) => sum(list.filter((o) => o.buy === buy && accepts(o, p)));
  const cross = (list) => {
    const at = [];
    for (let k = -50; k <= 50; k++) {
      const d = side(list, true, price(k));
      const s = side(list, false, price(k));
      at.push({ k, matched: d < s ? d : s });
    }
    const most = at.reduce((m, x) => (x.matched > m ? x.matched : m), 0n);
    if (most === 0n) return { k: 0, matched: 0n };
    return at
      .filter((x) => x.matched >= most - most / 100n)
      .sort((a, b) => Math.abs(a.k) - Math.abs(b.k) || a.k - b.k)[0];
  };

  // maker orders rank behind resting orders that accept the reference
  const resting = orders.filter((o) => !o.maker).map((o) => ({ ...o, counts: o.limit }));
  const cut = cross(resting);
  const total = (buy) => sum(resting.filter((o) => o.buy === buy));
  const left = (buy) => total(buy) - cut.matched;
  const guard = (buy) => {
    const firm = resting.filter((o) => o.buy === buy && accepts(o, reference));
    if (!firm.length || sum(firm) * 10n < left(!buy)) return null;
    const ks = firm.map((o) => level(buy, o.limit));
    return buy ? Math.min(...ks) - 1 : Math.max(...ks) + 1;
  };
  const ceiling = guard(true);
  const floor = guard(false);
  const book = orders.map((o) => {
    let counts = o.limit;
    if (o.maker && o.buy && ceiling !== null && price(ceiling) < counts) counts = price(ceiling);
    if (o.maker && !o.buy && floor !== null && price(floor) > counts) counts = price(floor);
    return { ...o, counts };
  });

  const best = cross(book);
  if (best.matched === 0n) return { price: reference, matched: 0n, fill: () => ({ low: 0n, high: 0n }) };
  // smaller fills first
  const rank = (o) => (o.buy ? -1 : 1) * level(o.buy, o.counts);
  const fill = (order) => {
    const o = book.find((x) => x.hash === order.hash);
    const same = book.filter((x) => x.buy === o.buy);
    const ahead = sum(same.filter((x) => rank(x) < rank(o)));
    const here = sum(same.filter((x) => rank(x) === rank(o)));
    let take = best.matched - ahead;
    take = take < 0n ? 0n : take > here ? here : take;
    return { low: (o.amount * take) / here, high: ceil(o.amount * take, here) };
  };
  return { price: price(best.k), matched: best.matched, fill };
}

async function operation(step) {
  const tx = await getJson(`${HORIZON}/transactions/${step.hash}`);
  check(tx.successful === true && (step.ledger ?? tx.ledger) === tx.ledger, step.step, step.hash);
  const ops = await getJson(`${HORIZON}/transactions/${step.hash}/operations`);
  return { ...ops._embedded.records[0], closed: Date.parse(tx.created_at) / 1000 };
}

async function round(name, run, config) {
  if (!run || !config) return check(false, `${name} is recorded`);
  const reference = config.start_price;
  // round 0 makers: sent once the ORDER phase of the new auction had ended
  const cutoff = Number(config.genesis) + Number(config.order_secs);
  const makersFrom = cutoff + Number(config.reveal_secs ?? 0);
  console.log(`\n${name}: auction ${run.auction}`);
  const orders = [];
  const claims = [];
  const seals = [];
  let cleared = 0;
  for (const step of run.steps) {
    if (!step.hash) continue;
    const op = await operation(step);
    if (op.type !== "invoke_host_function" || !op.parameters) continue;
    const [fn, ...args] = op.parameters.slice(1).map((p) => scVal(p.value));
    if (fn === "order") {
      const [, side, amount, limit, id] = args;
      const locked = op.asset_balance_changes[0];
      orders.push({
        hash: step.hash, id, owner: locked.from, buy: side === 0n, amount, limit,
        locked: stroops(locked.amount), maker: op.closed >= makersFrom,
      });
    } else if (fn === "seal") {
      const [, , hash, bond, id] = args;
      const paid = op.asset_balance_changes[0];
      seals.push({ owner: paid.from, id, hash, bond, step: step.step });
      check(stroops(paid.amount) === bond && paid.asset_issuer === record.quote.issuer && op.closed < cutoff, "sealed before the cutoff, only its bond moved", `${bond}`);
    } else if (fn === "reveal") {
      const [, id, side, amount, limit, salt] = args;
      const back = op.asset_balance_changes.find((c) => c.from === run.auction);
      const locked = op.asset_balance_changes.find((c) => c.to === run.auction);
      const seal = seals.find((s) => s.id === id && s.owner === locked.from);
      check(seal?.hash === sealHash(run.auction, locked.from, 0, side, amount, limit, salt), "the revealed order hashes to its seal", seal?.hash);
      // the whole window, 100 steps of 1 bp in a first round, on the order's size
      const width = ceil(amount * BigInt(reference), SCALE * 100n);
      check(seal?.bond >= width && stroops(back.amount) === seal.bond, "the bond covers the price window and came back");
      check(op.closed >= cutoff && op.closed < makersFrom, "revealed after new orders closed and before makers");
      if (seal) seal.opened = true;
      orders.push({
        hash: step.hash, id, owner: locked.from, buy: side === 0n, amount, limit,
        locked: stroops(locked.amount), maker: false,
      });
    } else if (fn === "claim") {
      const owner = op.asset_balance_changes?.[0]?.to;
      claims.push({ hash: step.hash, owner, id: args[1], changes: op.asset_balance_changes ?? [] });
    } else if (fn === "clear") cleared++;
  }
  check(orders.length > 0 && claims.length > 0, "the round has orders and claims");
  if (name === "short_run") {
    // the round number and other orders depend on visitors, so read only the transfers
    check(claims.every((c) => c.changes.length > 0), "every short auction claim paid out");
    return;
  }
  if (config.reveal_secs) {
    check(seals.some((s) => s.opened), "the round has a sealed order that opened");
    const lost = seals.filter((s) => !s.opened).reduce((t, s) => t + s.bond, 0n);
    const held = await ledgerEntry(balanceKey(record.quote.sac, run.auction));
    const amount = BigInt(held?.map.find((e) => e.key.symbol === "amount").val.i128 ?? 0);
    // anyone may have open orders in the auction by now, so it can hold more than this, never less
    check(amount >= lost, "the auction still holds the bonds never revealed", `${lost} USDC units of ${amount} held`);
  }
  const outcome = clear(orders, BigInt(reference));
  check(cleared === 1, "the round was cleared once");
  check(outcome.matched > 0n, "the orders cross", `matched ${outcome.matched}`);
  check(String(outcome.price) === run.clearing_price, "price recomputed from the orders", String(outcome.price));
  for (const claim of claims) {
    const o = orders.find((x) => x.id === claim.id && x.owner === claim.owner);
    if (!o) {
      check(false, "a claim matches a recorded order", String(claim.id));
      continue;
    }
    const { low, high } = outcome.fill(o);
    const want = o.buy
      ? { base: low, quote: o.locked - ceil(high * outcome.price, SCALE) }
      : { base: o.amount - high, quote: (low * outcome.price) / SCALE };
    const got = { base: 0n, quote: 0n };
    for (const c of claim.changes) {
      if (c.from !== run.auction || c.to !== o.owner) continue;
      if (c.asset_issuer === record.base.issuer) got.base += stroops(c.amount);
      if (c.asset_issuer === record.quote.issuer) got.quote += stroops(c.amount);
    }
    check(
      got.base === want.base && got.quote === want.quote,
      `order ${o.id} ${o.buy ? "buy " : "sell"} ${o.amount / SCALE} paid as the rule says`,
      `base ${got.base} quote ${got.quote}`,
    );
    if (run.fills) {
      const fill = run.fills.find((f) => f.claim_tx === claim.hash);
      check(
        fill?.address === o.owner &&
          fill.filled === String(o.buy ? low : high) &&
          fill.testeur === String(want.base) &&
          fill.usdc === String(want.quote),
        `recorded fill of ${fill?.name} matches`,
        `filled ${o.buy ? low : high}`,
      );
    }
  }
  if (run.fills) {
    check(run.fills.length === claims.length && claims.length === orders.length, "every order has one claim and one recorded fill");
    check(String(outcome.matched) === run.sold, "recorded size sold is the matched size", String(outcome.matched));
  }
}

/** The start price and the mainnet loss of size_run, worked out again from its saved mainnet reading. */
function reading(run, config) {
  if (!run || !config) return check(false, "size_run is recorded");
  console.log("\nsize_run: mainnet reading");
  const { reference } = run;
  const depth = JSON.parse(readFileSync(new URL(reference.depth_file, root)));
  // probeOut is the USDC for 100 EURC, so a hundredth of it is the price of one
  const price = String(BigInt(depth.probeOut) / 100n);
  check(price === reference.start_price && String(config.start_price) === price, "auction started at the mainnet rate of the reading", price);
  // loss against the rate of the 100 EURC order, in millionths
  const lost = 1_000_000n - (BigInt(depth.best.out) * 100n * SCALE * 1_000_000n) / (BigInt(depth.probeOut) * BigInt(depth.size));
  check(
    reference.mainnet_usdc === depth.best.out && reference.mainnet_loss === Number(lost) / 1_000_000,
    "recorded mainnet loss",
    `${Number(lost) / 10_000}%`,
  );
  check(
    reference.mainnet_ledgers[0] === depth.fromLedger && reference.mainnet_ledgers[1] === depth.toLedger,
    "recorded mainnet ledgers",
    reference.mainnet_ledgers.join(" to "),
  );
}

async function instances(current) {
  console.log("contracts");
  if (!current) console.log("      built from the source at commit e229202");
  const list = [
    ["daily", record.daily.id, record.daily],
    ["short", record.short.id, record.short],
    ["demo_run", record.demo_run?.auction, null],
    ["size_run", record.size_run?.auction, null],
  ];
  const configs = {};
  for (const [name, id, want] of list) {
    if (!id) {
      check(false, `${name} is recorded`);
      continue;
    }
    const val = await ledgerEntry(instanceKey(id));
    const deployed = val?.contract_instance.executable.wasm;
    check(deployed === record.wasm_hash, `${name} ${id} runs that wasm`, deployed);
    const entry = val?.contract_instance.storage.find((e) => e.key.vec?.[0].symbol === "Config");
    const cfg = Object.fromEntries((entry?.val.map ?? []).map((e) => [e.key.symbol, Object.values(e.val)[0]]));
    configs[name] = cfg;
    check(cfg.base === record.base.sac && cfg.quote === record.quote.sac, `${name} trades TESTEUR against USDC`);
    if (want)
      check(
        ["period_secs", "order_secs", "reveal_secs", "imbalance_secs", "start_price", "tick_bps"].every(
          (k) => String(cfg[k]) === String(want[k]),
        ),
        `${name} settings match the record`,
      );
  }
  return configs;
}

async function deployment(file, measured) {
  record = read(file);
  console.log(`\n${file}`);
  const configs = await instances(file === "testnet.json");
  console.log("\nsetup transactions");
  for (const step of record.steps) await operation(step);
  // the demo auction is new, so round 0 is priced around its start price
  await round("demo_run", record.demo_run, configs.demo_run);
  await round("short_run", record.short_run, configs.short);
  if (file === "testnet.json") {
    const { genesis, order_secs, reveal_secs, imbalance_secs } = configs.daily;
    const setAt = [genesis, order_secs, reveal_secs, imbalance_secs].reduce((t, n) => t + Number(n), 0) % 86_400;
    check(setAt === 43_200, "the daily price is set at 12:00:00 UTC", `${setAt} s after midnight`);
    // round 0 of the daily auction, recorded once its noon has passed
    if (record.daily_run) await round("daily_run", record.daily_run, configs.daily);
  }
  await round("size_run", record.size_run, configs.size_run);
  reading(record.size_run, configs.size_run);
  if (existsSync(new URL(`deployments/${measured}`, root))) {
    console.log("\ncost of clear");
    const { wasm_hash, runs } = read(measured);
    for (const run of runs) {
      const val = await ledgerEntry(instanceKey(run.auction));
      check(val?.contract_instance.executable.wasm === wasm_hash && wasm_hash === record.wasm_hash, `${run.orders} orders: auction runs the same wasm`);
      const tx = await getJson(`${HORIZON}/transactions/${run.clear_tx}`);
      check(
        tx.successful === true && String(tx.fee_charged) === run.fee_charged_stroops,
        `${run.orders} orders: clear succeeded and cost ${run.fee_charged_stroops} stroops`,
        run.clear_tx,
      );
    }
  }
}

/** A sale an agent made from a mandate: who signed, what the terms allowed, what moved. */
async function agentSale() {
  console.log("\nmandate.json");
  const run = read("mandate.json");
  const val = await ledgerEntry(instanceKey(run.mandate));
  const deployed = val?.contract_instance.executable.wasm;
  check(deployed === run.wasm_hash, `mandate ${run.mandate} runs the recorded wasm`, deployed);
  const fields = (map) => Object.fromEntries(map.map((e) => [e.key.symbol, e.val.map ? fields(e.val.map) : Object.values(e.val)[0]]));
  const kept = fields(val?.contract_instance.storage.find((e) => e.key.vec?.[0].symbol === "Mandate")?.val.map ?? []);
  check(
    ["owner", "agent", "auction"].every((k) => kept[k] === run[k]) &&
      kept.auction === record.short.id && kept.base === record.base.sac && kept.quote === record.quote.sac,
    "it names the owner, the agent, the short auction and its pair",
  );
  check(Object.entries(run.terms).every(([k, v]) => String(kept.terms?.[k]) === v), "the terms on chain are the recorded ones", JSON.stringify(run.terms));
  const [cap, bondCap, floor] = [run.terms.sell_cap, run.terms.bond_cap, run.terms.min_price].map(BigInt);
  const seen = {};
  let seal;
  for (const step of run.steps) {
    if (step.failed_tx) {
      const tx = await getJson(`${HORIZON}/transactions/${step.failed_tx}`);
      const { _embedded: ops } = await getJson(`${HORIZON}/transactions/${step.failed_tx}/operations`);
      const [fn, , side, amount] = ops.records[0].parameters.slice(1).map((p) => scVal(p.value));
      check(tx.successful === false && tx.source_account === run.agent, `${step.step}: failed on the ledger`, step.failed_tx);
      check(fn === "order" && side === 1n && amount === cap + 1n, "it was a sale one unit above the cap", String(amount));
      seen.failed = true;
    }
    if (!step.hash) continue;
    const op = await operation(step);
    if (!op.parameters) continue;
    const [fn, ...args] = op.parameters.slice(1).map((p) => scVal(p.value));
    const moves = op.asset_balance_changes ?? [];
    if (fn === "seal") {
      const [, round, hash, bond] = args;
      seal = { round, hash };
      check(op.source_account === run.agent && moves.length === 1 && moves[0].from === run.mandate && moves[0].to === run.auction, "the agent signed, the mandate paid the bond", String(bond));
      check(bond <= bondCap && String(round) === run.round, "the bond is within its cap");
    } else if (fn === "reveal") {
      const [, , side, amount, limit, salt] = args;
      check(op.source_account === run.agent && sealHash(run.auction, run.mandate, seal?.round, side, amount, limit, salt) === seal?.hash, "the agent opened the order it had sealed", seal?.hash);
      check(side === 1n && amount <= cap && limit >= floor, "a sale within the terms", `${amount} at ${limit}`);
    } else if (fn === "claim") {
      const paid = moves.filter((c) => c.from === run.auction && c.to === run.mandate && c.asset_issuer === record.quote.issuer);
      check(paid.length === 1 && String(stroops(paid[0].amount)) === run.received, "the dollars went to the mandate", run.received);
    } else if (fn === "withdraw") {
      check(op.source_account === run.owner && moves[0]?.from === run.mandate && moves[0]?.to === run.owner, "the owner took them out", moves[0]?.amount);
    }
    seen[fn] = true;
  }
  check(["failed", "seal", "reveal", "claim", "withdraw"].every((k) => seen[k]), "every part of the sale is recorded");
}

/** The deployed bytes are committed in deployments/wasm/. builds.json names the host whose build they
 *  are, and the hash of this source's build on hosts where the compiler's output differs.
 *  With requireBuild a missing local build fails instead of being skipped. */
async function code(requireBuild) {
  console.log("\ncontract code");
  const builds = read("wasm/builds.json");
  const host = `${process.platform}-${process.arch}`;
  const sha = (url) => createHash("sha256").update(readFileSync(url)).digest("hex");
  const now = read("testnet.json");
  const v1 = read("testnet-v1.json");
  const agent = read("mandate.json");
  // auction-v1 is built from the source at commit e229202, so only the committed file is compared
  for (const [name, id, hash, built] of [
    ["auction", now.short.id, now.wasm_hash, true],
    ["mandate", agent.mandate, agent.wasm_hash, true],
    ["auction-v1", v1.short.id, v1.wasm_hash, false],
  ]) {
    const val = await ledgerEntry(instanceKey(id));
    const deployed = val?.contract_instance.executable.wasm;
    const kept = sha(new URL(`deployments/wasm/${name}.wasm`, root));
    check(deployed === kept && kept === hash, `${name} on chain is deployments/wasm/${name}.wasm`, deployed);
    if (!built) continue;
    const wasm = new URL(`target/wasm32v1-none/release/${name}.wasm`, root);
    if (!existsSync(wasm)) {
      if (requireBuild) check(false, `${name} has a local build (stellar contract build)`);
      else console.log(`skip  ${name}: no local build (stellar contract build)`);
      continue;
    }
    const local = sha(wasm);
    const here = builds.other_hosts[host]?.[name];
    if (here && local !== deployed) {
      check(local === here, `${name} your build is the ${host} build of this source`, local);
      console.log(`note  ${name} is deployed from a ${builds.deployed_build} build, which ${host} does not reproduce byte for byte. CI on ${builds.deployed_build} compares it with the chain: ${builds.ci}`);
    } else {
      check(local === deployed, `${name} your build is the deployed code`, local);
    }
  }
}

async function main() {
  const codeOnly = process.argv.includes("--code");
  await code(codeOnly);
  if (codeOnly) {
    console.log(failed ? `\n${failed} check(s) failed` : "\nthe contract code matches");
    process.exit(failed ? 1 : 0);
  }
  await deployment("testnet.json", "measure.json");
  record = read("testnet.json");
  await agentSale();
  await deployment("testnet-v1.json", "measure-v1.json");
  const offers = await getJson(`${HORIZON}/accounts/${record.base.issuer}/offers`);
  check(
    offers._embedded.records.some((o) => o.selling.asset_code === record.base.code && o.buying.asset_type === "native"),
    "TESTEUR is still on sale for XLM, so a visitor can get it",
  );
  console.log(failed ? `\n${failed} check(s) failed` : "\nevery recorded round matches");
  process.exit(failed ? 1 : 0);
}

await main();
