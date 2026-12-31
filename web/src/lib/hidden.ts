import { UserError } from './errors.ts';
import { sealHash, type Hidden } from './seal.ts';

/** A sealed order as this browser keeps it: the only copy of what the chain holds a hash of. */
export type Stored = Hidden & { contract: string; owner: string; id: bigint };

const KEY = 'noon-sealed';
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export const encode = (list: Stored[]) =>
  JSON.stringify(
    list.map((s) => ({ ...s, id: String(s.id), round: String(s.round), amount: String(s.amount), limit: String(s.limit), salt: hex(s.salt) })),
  );

export const decode = (text: string | null): Stored[] =>
  (text ? (JSON.parse(text) as Record<string, string | number>[]) : []).map((s) => ({
    contract: String(s.contract),
    owner: String(s.owner),
    id: BigInt(s.id),
    round: BigInt(s.round),
    side: Number(s.side),
    amount: BigInt(s.amount),
    limit: BigInt(s.limit),
    salt: Uint8Array.from(String(s.salt).match(/../g) ?? [], (h) => parseInt(h, 16)),
  }));

const same = (a: Stored, b: Pick<Stored, 'contract' | 'owner' | 'id'>) => a.contract === b.contract && a.owner === b.owner && a.id === b.id;

export const stored = (contract: string, owner: string) => decode(localStorage.getItem(KEY)).filter((s) => s.contract === contract && s.owner === owner);
export const keep = (s: Stored) => localStorage.setItem(KEY, encode([...decode(localStorage.getItem(KEY)).filter((o) => !same(o, s)), s]));
export const drop = (s: Pick<Stored, 'contract' | 'owner' | 'id'>) =>
  localStorage.setItem(KEY, encode(decode(localStorage.getItem(KEY)).filter((o) => !same(o, s))));

/**
 * The orders of a backup file that this account can still open here. Each one must hash to what the chain
 * holds, because a reveal with any other figure is refused and the bond is lost.
 */
export async function restorable(text: string, contract: string, owner: string, sealed: (s: Stored) => Promise<{ hash: Uint8Array } | null>) {
  let list: Stored[] = [];
  try {
    list = decode(text);
  } catch {
    // not JSON, or a field that is no number: the same answer as an empty file
  }
  if (!list.length || list.some((s) => s.salt.length !== 32)) throw new UserError('This file is not a Noon backup.');
  const mine = list.filter((s) => s.contract === contract && s.owner === owner);
  if (!mine.length) throw new UserError('This backup is for another account or auction.');
  const open: Stored[] = [];
  for (const s of mine) {
    const on = await sealed(s);
    if (!on) continue;
    if (hex(on.hash) !== hex(sealHash(contract, owner, s))) throw new UserError('This backup does not match the sealed order on chain.');
    open.push(s);
  }
  if (!open.length) throw new UserError('Nothing to restore: that order is already opened, or was never sealed.');
  return open;
}
