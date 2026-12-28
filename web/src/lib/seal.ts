import { Address, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';

export type Hidden = { round: bigint; side: number; amount: bigint; limit: bigint; salt: Uint8Array };

/** sha256 of the XDR that `reveal` hashes: contract, trader, round, side, amount, limit, salt. */
export function sealHash(contract: string, who: string, h: Hidden): Uint8Array {
  const content = xdr.ScVal.scvVec([
    new Address(contract).toScVal(),
    new Address(who).toScVal(),
    nativeToScVal(h.round, { type: 'u64' }),
    nativeToScVal(h.side, { type: 'u32' }),
    nativeToScVal(h.amount, { type: 'i128' }),
    nativeToScVal(h.limit, { type: 'i128' }),
    nativeToScVal(h.salt, { type: 'bytes' }),
  ]);
  return hash(content.toXDR());
}

/** The bond a size needs: the whole width of the price window on it, rounded up as the contract does. */
export const bondFor = (reference: bigint, tickBps: number, amount: bigint) =>
  (amount * reference * 100n * BigInt(tickBps) + 99_999_999_999n) / 100_000_000_000n;
