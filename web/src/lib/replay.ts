// The recorded large sale, stage by stage, read from deployments data alone: no network.
import type { SizeRun } from '../config.ts';

// the grid run/demo.sh deploys that auction with: 101 prices, 1 bp apart, the reference in the middle
const TICK_BPS = 1;
const UNIT = 10_000_000n;

export type Bid = { tick: number; side: number; amount: bigint; under: number; tx: string };

export function replay(run: SizeRun) {
  const reference = BigInt(run.reference.start_price);
  const step = (pattern: RegExp) => {
    for (const s of run.steps) {
      const m = pattern.exec(s.step);
      if (m) return { m, tx: s.hash };
    }
    throw new Error(`The recorded round has no step like ${pattern.source}`);
  };
  const order = (pattern: RegExp, side: number): Bid => {
    const { m, tx } = step(pattern);
    const limit = BigInt(m[2]);
    const bps = Number(((limit - reference) * 100_000n) / reference) / 10;
    return { tick: 50 + Math.round(bps / TICK_BPS), side, amount: BigInt(m[1]) * UNIT, under: Math.round(-bps), tx };
  };
  const seal = step(/^seller seals .* bond (\d+) USDC units/);
  const price = BigInt(run.clearing_price);
  const sold = BigInt(run.sold);
  const worth = (sold * reference) / UNIT;
  const got = (sold * price) / UNIT;
  const mainnet = BigInt(run.reference.mainnet_usdc);
  return {
    reference,
    tickBps: TICK_BPS,
    sold,
    price,
    bond: BigInt(seal.m[1]),
    sealTx: seal.tx,
    seller: order(/^seller reveals: sells (\d+), limit (\d+)/, 1),
    bids: ['a', 'b', 'c'].map((k) => order(new RegExp(`^maker_${k} buys up to (\\d+), limit (\\d+)`), 0)),
    clearTx: step(/^clear /).tx,
    got,
    lost: Number(worth - got) / Number(worth),
    mainnet,
    mainnetLost: Number(worth - mainnet) / Number(worth),
  };
}

export type Replay = ReturnType<typeof replay>;

/** 0 sealed, 1 opened, 2 to 4 one more maker each, 5 cleared. */
export const STAGES = 6;

/** What the chain showed at that stage: the orders, and the size still unfilled once it is public. */
export function at(r: Replay, stage: number) {
  const bids = r.bids.slice(0, Math.max(0, stage - 1));
  const orders = stage === 0 ? [] : [r.seller, ...bids].map((o) => ({ tick: o.tick, side: o.side, amount: o.amount, cancelled: false }));
  const filled = bids.reduce((n, b) => n + b.amount, 0n);
  return { orders, leftover: stage === 0 ? null : filled < r.sold ? r.sold - filled : 0n };
}
