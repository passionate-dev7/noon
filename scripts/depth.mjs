#!/usr/bin/env node
// Today's mainnet loss for selling EURC for USDC, per venue and split across all
// of them. Read only: Soroban calls are simulated, nothing is signed or sent.
// Every request and raw response is saved under deployments/depth/.
//
//   cd web && npm install && cd .. && node scripts/depth.mjs [whole EURC, default 100000]
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PROBE, STEPS, UNIT, fromDecimal, lossAgainst, readDepth, toDecimal } from "../web/src/lib/depth.ts";

const { Account, Address, Contract, Networks, TransactionBuilder, nativeToScVal, scValToNative, xdr } =
  createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");

const RPC = "https://mainnet.sorobanrpc.com";
const EURC = "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV";
const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const XLM = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
// from soroswap/core public/mainnet.contracts.json and Phoenix's factory query_pools
const SOROSWAP_ROUTER = "CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH";
const PHOENIX_EURC_XLM = "CBISULYO5ZGS32WTNCBMEFCNKNSLFXCQ4Z3XHVDP4X4FLPSEALGSY3PS";
const PHOENIX_XLM_USDC = [
  "CBHCRSVX3ZZ7EGTSYMKPEFGZNWRVCSESQR3UABET4MIW52N4EVU6BIZX",
  "CBENABXP6C4C7WG6KB7JQOTDS5GIIXF3IX3PIYNZFCDZDWUHITO2HZ4S",
];

const raw = [];
const i128 = (n) => nativeToScVal(n, { type: "i128" });
const address = (a) => new Address(a).toScVal();
const source = new Account("GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", "0");

/** Simulate a contract call; null when the contract refuses it (no route at this size). */
async function read(contract, fn, ...args) {
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: Networks.PUBLIC })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(0)
    .build();
  const body = { jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: { transaction: tx.toXDR() } };
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${res.status} from ${RPC}`);
  const { result, error } = await res.json();
  if (error) throw new Error(JSON.stringify(error));
  raw.push({ request: `simulate ${contract} ${fn}`, body, response: result });
  return result.error ? null : scValToNative(xdr.ScVal.fromXDR(result.results[0].xdr, "base64"));
}

async function soroswap(amount) {
  const path = xdr.ScVal.scvVec([address(EURC), address(USDC)]);
  const out = await read(SOROSWAP_ROUTER, "router_get_amounts_out", i128(amount), path);
  return out?.at(-1) ?? null;
}

async function phoenix(amount) {
  const swap = async (pool, from, n) => (await read(pool, "simulate_swap", address(from), i128(n)))?.ask_amount ?? null;
  const xlm = await swap(PHOENIX_EURC_XLM, EURC, amount);
  if (xlm === null) return null;
  let best = null;
  for (const pool of PHOENIX_XLM_USDC) {
    const out = await swap(pool, XLM, xlm);
    if (out !== null && (best === null || out > best)) best = out;
  }
  return best;
}

const max = (a, b) => (a === null || (b !== null && b > a) ? b : a);

/** quotes[v][k]: USDC from venue v alone for k/STEPS of the order. */
function split(quotes) {
  let best = [0n, ...Array(STEPS).fill(null)];
  let took = [];
  for (const q of quotes) {
    const next = best.slice();
    const choice = Array(STEPS + 1).fill(0);
    for (let total = 1; total <= STEPS; total++)
      for (let k = 1; k <= total; k++) {
        if (best[total - k] === null || q[k] === null) continue;
        const out = best[total - k] + q[k];
        if (next[total] === null || out > next[total]) [next[total], choice[total]] = [out, k];
      }
    best = next;
    took.push(choice);
  }
  const steps = [];
  for (let v = quotes.length - 1, total = STEPS; v >= 0; v--) {
    steps[v] = took[v][total];
    total -= steps[v];
  }
  return { out: best[STEPS], steps };
}

const size = BigInt(process.argv[2] ?? "100000");
const amount = size * UNIT;
const parts = Array.from({ length: STEPS }, (_, i) => (amount * BigInt(i + 1)) / BigInt(STEPS));

const classic = await readDepth(amount);
// readDepth keeps every raw response: take the per-slice quotes from those
const horizon = new Map();
const aquarius = new Map();
for (const r of classic.raw) {
  if (r.request.includes("/paths/strict-send")) {
    const asked = fromDecimal(new URL(r.request.split(" ")[1]).searchParams.get("source_amount"));
    const outs = r.response._embedded.records.map((x) => fromDecimal(x.destination_amount));
    horizon.set(asked, outs.reduce(max, null));
  } else if (r.body) {
    aquarius.set(BigInt(r.body.amount), r.response.success ? BigInt(String(r.response.amount).split(".")[0]) : null);
  }
}

const venues = [
  { name: "Stellar DEX and classic pools", quote: async (n) => horizon.get(n) },
  { name: "Aquarius", quote: async (n) => aquarius.get(n) },
  { name: "Soroswap", quote: soroswap },
  { name: "Phoenix via XLM", quote: phoenix },
];
for (const v of venues) {
  v.quotes = [0n];
  for (const n of parts) v.quotes.push(await v.quote(n));
  v.probe = await v.quote(PROBE) ?? null;
}
const probeOut = venues.reduce((a, v) => max(a, v.probe), classic.probeOut);
const best = split(venues.map((v) => v.quotes));
// more venues can never do worse than the two-venue split the web computes itself
if (best.out === null || best.out < classic.split.out) throw new Error(`split ${best.out} is below ${classic.split.out}`);

const pct = (out) => (out === null ? "no route" : `loss ${(lossAgainst(out, amount, probeOut) * 100).toFixed(2)}%`);
console.log(`Sell ${size} EURC for USDC on mainnet, ledgers ${classic.fromLedger} to ${classic.toLedger}, ${classic.readAt}`);
console.log(`reference: best rate for ${toDecimal(PROBE)} EURC gives ${toDecimal(probeOut)} USDC`);
for (const v of venues) {
  const out = v.quotes[STEPS];
  console.log(`  ${v.name.padEnd(30)} alone: ${out === null ? "" : toDecimal(out) + " USDC, "}${pct(out)}`);
}
const shares = venues.map((v, i) => [v.name, best.steps[i]]).filter(([, k]) => k > 0);
console.log(`best split over all venues: ${toDecimal(best.out)} USDC, ${pct(best.out)}`);
console.log(`  ${shares.map(([name, k]) => `${k}/${STEPS} ${name}`).join(", ")}`);

const dir = new URL("../deployments/depth/", import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`depth-${size}-${classic.toLedger}.json`, dir);
const report = {
  size: amount,
  fromLedger: classic.fromLedger,
  toLedger: classic.toLedger,
  readAt: classic.readAt,
  probeOut,
  venues: venues.map((v) => ({ name: v.name, quotes: v.quotes })),
  best: { out: best.out, steps: best.steps, loss: lossAgainst(best.out, amount, probeOut) },
  raw: [...classic.raw, ...raw],
};
writeFileSync(file, JSON.stringify(report, (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
console.log(`raw responses: ${file.pathname}`);
