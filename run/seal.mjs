#!/usr/bin/env node
// The hash of a sealed order, worked out without any dependency:
//   node run/seal.mjs CONTRACT TRADER ROUND SIDE AMOUNT LIMIT_PRICE SALT_HEX
// It is the sha256 of the XDR of a contract vector with those seven values.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

/** A strkey (G... or C...) to its 32 raw bytes. */
export function strkey(s) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const c of s) {
    value = ((value << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) bytes.push((value >> (bits -= 8)) & 0xff);
  }
  return Buffer.from(bytes.slice(1, -2));
}

export const u32 = (n) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n].map((x) => x & 0xff));

const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(n);
  return b;
};
// an account address carries the key type before its bytes
const address = (a) => Buffer.concat([u32(18), a[0] === "G" ? Buffer.concat([u32(0), u32(0)]) : u32(1), strkey(a)]);
const i128 = (n) => Buffer.concat([u32(10), u64(n >> 64n), u64(n & 0xffffffffffffffffn)]);

export function sealHash(contract, who, round, side, amount, limit, salt) {
  const parts = [
    address(contract),
    address(who),
    Buffer.concat([u32(5), u64(BigInt(round))]),
    Buffer.concat([u32(3), u32(Number(side))]),
    i128(BigInt(amount)),
    i128(BigInt(limit)),
    Buffer.concat([u32(13), u32(32), Buffer.from(salt, "hex")]),
  ];
  const xdr = Buffer.concat([u32(16), u32(1), u32(parts.length), ...parts]);
  return createHash("sha256").update(xdr).digest("hex");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 7 || !/^[0-9a-f]{64}$/.test(args[6])) {
    console.error("usage: node run/seal.mjs CONTRACT TRADER ROUND SIDE(0 buy, 1 sell) AMOUNT LIMIT_PRICE SALT_HEX");
    process.exit(2);
  }
  console.log(sealHash(...args));
}
