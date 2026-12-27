import { PASSPHRASE } from '../config.ts';
import type { Signer } from './chain.ts';
import { UserError, explain } from './errors.ts';

let ready: Promise<typeof import('@creit.tech/stellar-wallets-kit/sdk').StellarWalletsKit> | null = null;

// loaded on demand: most visitors never connect a wallet
function kit() {
  ready ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
      import('@creit.tech/stellar-wallets-kit/sdk'),
      import('@creit.tech/stellar-wallets-kit/modules/utils'),
      import('@creit.tech/stellar-wallets-kit/types'),
    ]);
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  })();
  return ready;
}

export async function connectWallet(): Promise<Signer> {
  try {
    const k = await kit();
    const { address } = await k.authModal();
    return {
      address,
      name: 'Your wallet',
      sign: async (txXdr) => {
        // not every wallet reports its network; a wrong one fails signature checks on testnet anyway
        const net = await k.getNetwork().catch(() => null);
        if (net && net.networkPassphrase !== PASSPHRASE)
          throw new UserError('Your wallet is not on testnet. Switch networks and try again.');
        const { signedTxXdr } = await k.signTransaction(txXdr, { networkPassphrase: PASSPHRASE, address });
        return signedTxXdr;
      },
    };
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError(explain(err));
  }
}

export async function disconnectWallet() {
  await (await kit()).disconnect();
}
