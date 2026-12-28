import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { FRIENDBOT, HORIZON_TESTNET, PASSPHRASE, RPC_URL } from '../config.ts';
import { toDecimal } from './depth.ts';
import { UserError, explain } from './errors.ts';

export const server = new rpc.Server(RPC_URL);

export type Signer = {
  address: string;
  name: string;
  sign: (txXdr: string) => Promise<string>;
};

export function keypairSigner(secret: string, name: string): Signer {
  const kp = Keypair.fromSecret(secret);
  return {
    address: kp.publicKey(),
    name,
    sign: async (x) => {
      const tx = TransactionBuilder.fromXDR(x, PASSPHRASE);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
export const u64 = (v: bigint | number) => nativeToScVal(BigInt(v), { type: 'u64' });
export const u32 = (v: number) => nativeToScVal(v, { type: 'u32' });

export function withTimeout<T>(p: Promise<T>, ms = 20_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Request timed out')), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

async function readJson(url: string, ms = 20_000): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Read-only contract call through simulation. */
export async function view<T>(
  contract: string,
  fn: string,
  args: xdr.ScVal[] = [],
  net = { server, passphrase: PASSPHRASE as string },
): Promise<T> {
  const source = new Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: net.passphrase })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim = await withTimeout(net.server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result) throw new Error(`${fn} returned nothing`);
  return scValToNative(sim.result.retval) as T;
}

export type Sent = { hash: string; value: unknown };
export type Progress = (stage: 'preparing' | 'signing' | 'pending', hash?: string) => void;

const FEE = '1000000';

/** Builds, signs, submits and waits for a final state. Resolves only on SUCCESS. */
async function postTx(
  signer: Signer,
  ops: xdr.Operation[],
  soroban: boolean,
  progress?: Progress,
): Promise<Sent> {
  let hash: string | undefined;
  try {
    progress?.('preparing');
    const account = await withTimeout(server.getAccount(signer.address));
    const builder = new TransactionBuilder(account, { fee: FEE, networkPassphrase: PASSPHRASE });
    for (const op of ops) builder.addOperation(op);
    let tx = builder.setTimeout(120).build();
    if (soroban) {
      const sim = await withTimeout(server.simulateTransaction(tx), 30_000);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
      if (rpc.Api.isSimulationRestore(sim))
        throw new UserError('A contract entry has been archived and needs a restore before this call.');
      tx = rpc.assembleTransaction(tx, sim).build();
    }
    progress?.('signing');
    const signed = TransactionBuilder.fromXDR(await signer.sign(tx.toXDR()), PASSPHRASE);
    hash = Array.from(signed.hash(), (b) => b.toString(16).padStart(2, '0')).join('');
    const sent = await withTimeout(server.sendTransaction(signed), 30_000);
    if (sent.status === 'ERROR') {
      const reason = sent.errorResult?.result.type ?? 'unknown';
      throw Object.assign(new UserError(`The network refused the transaction (${reason}). Nothing moved.`), { refused: true });
    }
    if (sent.status === 'TRY_AGAIN_LATER') throw new UserError('The network is busy. Nothing was sent. Try again.');
    progress?.('pending', hash);
    return { hash, value: await waitLedger(hash) };
  } catch (err) {
    if (err instanceof UserError) {
      err.hash ??= hash;
      throw err;
    }
    throw new UserError(explain(err), hash);
  }
}

/** Polls until the transaction is final. A pending transaction is never reported as success. */
async function waitLedger(hash: string): Promise<unknown> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    let res: rpc.Api.GetTransactionResponse;
    try {
      res = await withTimeout(server.getTransaction(hash), 10_000);
    } catch {
      continue;
    }
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS)
      return res.returnValue ? scValToNative(res.returnValue) : null;
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      const code = res.resultXdr?.result.type ?? 'failed';
      throw Object.assign(new UserError(`The transaction failed on the ledger (${code}). Nothing moved.`, hash), {
        refused: true,
      });
    }
  }
  throw new UserError(
    'No final result after 90 seconds. It may still succeed: check the transaction link before retrying.',
    hash,
  );
}

/** A contract operation that already carries its authorization, such as an account contract's. */
export const operate = (signer: Signer, op: xdr.Operation, progress?: Progress) => postTx(signer, [op], true, progress);

export function invoke(
  signer: Signer,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  progress?: Progress,
) {
  return operate(signer, Operation.invokeContractFunction({ contract, function: fn, args }), progress);
}

/** Trustlines for every asset in one transaction. */
export function trust(signer: Signer, assets: Asset[], progress?: Progress) {
  return postTx(signer, assets.map((asset) => Operation.changeTrust({ asset })), false, progress);
}

/** XLM needed on the testnet DEX to receive `amount` of an asset, with the route. */
async function quoteBuy(asset: Asset, amount: string) {
  const q = new URLSearchParams({
    source_assets: 'native',
    destination_asset_type: asset.getCode().length > 4 ? 'credit_alphanum12' : 'credit_alphanum4',
    destination_asset_code: asset.getCode(),
    destination_asset_issuer: asset.getIssuer()!,
    destination_amount: amount,
  });
  const { status, body } = await readJson(`${HORIZON_TESTNET}/paths/strict-receive?${q}`);
  const best = body?._embedded?.records?.[0];
  if (status !== 200 || !best)
    throw new UserError(`The testnet DEX has no offers for ${amount} ${asset.getCode()} right now.`);
  return {
    xlm: Number(best.source_amount),
    path: (best.path as { asset_type: string; asset_code: string; asset_issuer: string }[]).map((p) =>
      p.asset_type === 'native' ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
    ),
  };
}

export async function buyWithXlm(signer: Signer, wants: { asset: Asset; amount: string }[], progress?: Progress) {
  const ops = await Promise.all(
    wants.map(async ({ asset, amount }) => {
      const q = await quoteBuy(asset, amount);
      return Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: (q.xlm * 1.05).toFixed(7),
        destination: signer.address,
        destAsset: asset,
        destAmount: amount,
        path: q.path,
      });
    }),
  );
  return postTx(signer, ops, false, progress);
}
/** Sells an asset on the testnet exchange at any price: the point is to hand test money back. */
export function sellForXlm(signer: Signer, asset: Asset, amount: string) {
  const op = Operation.pathPaymentStrictSend({
    sendAsset: asset,
    sendAmount: amount,
    destination: signer.address,
    destAsset: Asset.native(),
    destMin: '0.0000001',
  });
  return postTx(signer, [op], false);
}

/** Hands back what is left of a test token for XLM. A holder with none is skipped. */
export async function sellBack(signer: Signer, token: string, asset: Asset) {
  const left = await balance(token, signer.address);
  if (left) await sellForXlm(signer, asset, toDecimal(left));
}

// asked over RPC: a Horizon 404 for a new account would show up as a console error
export async function accountExists(address: string): Promise<boolean> {
  try {
    await withTimeout(server.getAccount(address));
    return true;
  } catch (err) {
    if (/account not found/i.test(err instanceof Error ? err.message : String(err))) return false;
    throw new UserError('Testnet RPC did not answer. Try again.');
  }
}

export async function friendbot(address: string): Promise<string | null> {
  if (await accountExists(address)) return null;
  const { status, body } = await readJson(`${FRIENDBOT}?addr=${address}`, 45_000);
  if (status === 200 && body?.hash) {
    await waitLedger(body.hash);
    return body.hash;
  }
  if (await accountExists(address)) return null;
  throw new UserError('Friendbot (the testnet faucet) refused to fund the account. Wait a minute and try again.');
}

/** SAC balance, or null when the account has no trustline for the asset. */
export async function balance(token: string, holder: string): Promise<bigint | null> {
  try {
    return await view<bigint>(token, 'balance', [addr(holder)]);
  } catch (err) {
    if (/trustline entry is missing|account entry is missing|Error\(Contract, #(13|6)\)/.test(String(err))) return null;
    throw err;
  }
}
