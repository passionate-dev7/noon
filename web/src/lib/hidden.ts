import type { Hidden } from './seal.ts';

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
