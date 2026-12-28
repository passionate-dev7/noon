// Read-only mainnet quotes. Nothing is signed or submitted on mainnet.
export const EURC_ISSUER = 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2';
export const USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const EURC_SAC = 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV';
const USDC_SAC = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
const HORIZON = 'https://horizon.stellar.org';
const AQUA = 'https://amm-api.aqua.network/pools/find-path/';

export const UNIT = 10_000_000n;
export const STEPS = 10;
/** size of the small order whose rate the loss is measured against */
export const PROBE = 100n * UNIT;

export const toDecimal = (stroops: bigint) =>
  `${stroops / UNIT}.${(stroops % UNIT).toString().padStart(7, '0')}`;

export function fromDecimal(s: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s);
  if (!m) throw new Error(`not an amount: ${s}`);
  return BigInt(m[1]) * UNIT + BigInt((m[2] ?? '').padEnd(7, '0'));
}

export type Split = { out: bigint; pathSteps: number };

/** path[k] and aqua[k] are the USDC received for k/STEPS of the order on that venue alone; null is no route. */
export function bestSplit(path: (bigint | null)[], aqua: (bigint | null)[]): Split | null {
  let best: Split | null = null;
  const n = path.length - 1;
  for (let k = 0; k <= n; k++) {
    const a = path[k];
    const b = aqua[n - k];
    if (a === null || b === null) continue;
    if (!best || a + b > best.out) best = { out: a + b, pathSteps: k };
  }
  return best;
}

/** Share of value lost against the small-order rate, 0 to 1. */
export function lossAgainst(out: bigint, size: bigint, probeOut: bigint, probe: bigint = PROBE): number {
  return Number(1_000_000n - (out * probe * 1_000_000n) / (probeOut * size)) / 1_000_000;
}

const TIMEOUT = 4_000;
/** how long a read is reused across pages and size clicks */
export const REUSE = 60_000;

export type Raw = { request: string; body?: unknown; response: unknown };

async function json(url: string, init: RequestInit, raw: Raw[], body?: unknown): Promise<any> {
  const venue = url.startsWith(HORIZON) ? 'Horizon' : 'Aquarius';
  let res: Response | undefined;
  // a venue that limits bursts fails the request outright: ask once more, then give up so a figure is never kept waiting
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) }).catch(() => undefined);
    if (res?.ok || attempt === 1) break;
    await new Promise((r) => setTimeout(r, 800));
  }
  if (!res) throw new Error(`${venue} did not answer. It limits bursts of requests.`);
  if (!res.ok) throw new Error(`${venue} answered ${res.status}.`);
  const data = await res.json();
  raw.push({ request: `${init.method ?? 'GET'} ${url}`, body, response: data });
  return data;
}

async function quotePath(amount: bigint, raw: Raw[]): Promise<bigint | null> {
  const q = new URLSearchParams({
    source_asset_type: 'credit_alphanum4',
    source_asset_code: 'EURC',
    source_asset_issuer: EURC_ISSUER,
    source_amount: toDecimal(amount),
    destination_assets: `USDC:${USDC_ISSUER}`,
  });
  const data = await json(`${HORIZON}/paths/strict-send?${q}`, {}, raw);
  const outs: bigint[] = data._embedded.records.map((r: any) => fromDecimal(r.destination_amount));
  return outs.length ? outs.reduce((a, b) => (b > a ? b : a)) : null;
}

async function quoteAqua(amount: bigint, raw: Raw[]): Promise<bigint | null> {
  const body = { token_in_address: EURC_SAC, token_out_address: USDC_SAC, amount: amount.toString() };
  const data = await json(
    AQUA,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    raw,
    body,
  );
  return data.success ? BigInt(String(data.amount).split('.')[0]) : null;
}

async function latestLedger(raw: Raw[]): Promise<number> {
  return (await json(`${HORIZON}/`, {}, raw)).history_latest_ledger;
}

export type Reading = {
  size: bigint;
  probeOut: bigint;
  path: bigint | null;
  aqua: bigint | null;
  split: Split;
  loss: number;
  fromLedger: number;
  toLedger: number;
  readAt: string;
  raw: Raw[];
};

export async function readDepth(size: bigint): Promise<Reading> {
  const raw: Raw[] = [];
  const fromLedger = await latestLedger(raw);
  const parts = Array.from({ length: STEPS }, (_, i) => (size * BigInt(i + 1)) / BigInt(STEPS));
  // Aquarius is asked one size at a time: it refuses browser bursts
  const aquaInTurn = async () => {
    const out: (bigint | null)[] = [];
    for (const amount of [PROBE, ...parts]) out.push(await quoteAqua(amount, raw));
    return out;
  };
  const [[probeAqua, ...aqua], probePath, path] = await Promise.all([
    aquaInTurn(),
    quotePath(PROBE, raw),
    Promise.all(parts.map((p) => quotePath(p, raw))),
  ]);
  const toLedger = await latestLedger(raw);
  const probeOut = [probePath, probeAqua].reduce<bigint>((a, b) => (b !== null && b > a ? b : a), 0n);
  const split = bestSplit([0n, ...path], [0n, ...aqua]);
  if (!probeOut || !split) throw new Error('No route from EURC to USDC for this size right now.');
  return {
    size,
    probeOut,
    path: path[STEPS - 1],
    aqua: aqua[STEPS - 1],
    split,
    loss: lossAgainst(split.out, size, probeOut),
    fromLedger,
    toLedger,
    readAt: new Date().toISOString(),
    raw,
  };
}

const reads = new Map<string, { at: number; read: Promise<Reading> }>();

/** readDepth, shared: the same size asked again within REUSE gets the same read, with its own read time. fresh asks the venues again. */
export function readDepthShared(size: bigint, fresh = false): Promise<Reading> {
  const key = size.toString();
  const kept = reads.get(key);
  if (!fresh && kept && Date.now() - kept.at < REUSE) return kept.read;
  const read = readDepth(size);
  reads.set(key, { at: Date.now(), read });
  read.catch(() => reads.get(key)?.read === read && reads.delete(key));
  return read;
}
