// Reads today's mainnet loss and saves every request and raw response.
// Usage: npm run depth -- 100000
import { writeFileSync, mkdirSync } from 'node:fs';
import { UNIT, readDepth, toDecimal } from '../src/lib/depth.ts';

const size = BigInt(process.argv[2] ?? '100000');
const r = await readDepth(size * UNIT);
const dir = new URL('../evidence/', import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`depth-${size}-${r.toLedger}.json`, dir);
writeFileSync(file, JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
console.log(`EURC ${size} to USDC, ledgers ${r.fromLedger} to ${r.toLedger}, ${r.readAt}`);
console.log(`best split: ${toDecimal(r.split.out)} USDC, loss ${(r.loss * 100).toFixed(2)}%, ${r.split.pathSteps}/10 on the path payment`);
console.log(`path payment alone: ${r.path === null ? 'no route' : toDecimal(r.path)}, Aquarius alone: ${r.aqua === null ? 'no route' : toDecimal(r.aqua)}`);
console.log(`raw responses: ${file.pathname}`);
