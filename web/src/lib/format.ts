import { UNIT } from './depth.ts';

/** 7-decimal stroops to a grouped figure with 2 decimals, rounded down. */
export function money(v: bigint): string {
  const cents = v / (UNIT / 100n);
  return `${(cents / 100n).toLocaleString('en-US')}.${(cents % 100n).toString().padStart(2, '0')}`;
}

export const percent = (x: number) => `${(x * 100).toFixed(Math.abs(x) < 0.1 ? 2 : 1)}%`;

/** USDC per euro. */
export const price = (v: bigint) => (Number(v) / Number(UNIT)).toFixed(5);

export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export const utc = (unix: number) => `${new Date(unix * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
