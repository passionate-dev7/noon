import { Networks } from '@stellar/stellar-sdk';

export const PASSPHRASE = Networks.TESTNET;
export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
export const FRIENDBOT = 'https://friendbot.stellar.org';
export const EXPLORER = 'https://stellar.expert/explorer/testnet';

/** The 100,000 euro round that run/size.sh ran, as recorded and checked by run/verify.mjs. */
export type SizeRun = {
  auction: string;
  run_at: string;
  clearing_price: string;
  sold: string;
  steps: { step: string; hash: string }[];
  fills: { address: string; filled: string; testeur: string; usdc: string; claim_tx: string }[];
  reference: { start_price: string; read_at?: string; mainnet_usdc: string; mainnet_loss: number; mainnet_ledgers: number[] };
};

export type Deployment = { daily: string; short: string; sizeRun?: SizeRun };

// resolved at build time; absent until the contracts are deployed
const files = import.meta.glob<{ default: Record<string, unknown> }>('../../deployments/testnet.json', { eager: true });

function read(): Deployment | null {
  const json = Object.values(files)[0]?.default;
  if (!json) return null;
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = json[k] ?? (json.contracts as Record<string, unknown> | undefined)?.[k];
      const id = typeof v === 'string' ? v : (v as { id?: string } | undefined)?.id;
      if (id?.startsWith('C')) return id;
    }
    return null;
  };
  const daily = pick('auction', 'daily', 'auction_daily');
  const short = pick('demo', 'short', 'auction_short', 'auction_demo');
  const sizeRun = json.size_run as SizeRun | undefined;
  return daily || short ? { daily: (daily ?? short)!, short: (short ?? daily)!, sizeRun } : null;
}

export const DEPLOYMENT = read();
export const LOAD_ERROR =
  'Could not load contract addresses: this build found none in deployments/testnet.json. Build again from a full checkout of the repository.';
