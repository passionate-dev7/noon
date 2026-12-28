import { DEPLOYMENT } from '../config.ts';
import { replay } from '../lib/replay.ts';

export const RECORDED_SIZE = 100_000;

const run = DEPLOYMENT?.sizeRun;
const r = run && replay(run);

/** The mainnet read recorded with the 100,000 euro round. It stands in for that size when the live read fails, and is always labelled as recorded. */
export const RECORDED = r && run ? { loss: r.mainnetLost, out: r.mainnet, at: run.reference.read_at ?? run.run_at } : null;

export const stamp = (at: string) => at.slice(0, 16).replace('T', ' ') + ' UTC';
