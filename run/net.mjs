// Testnet accounts and transactions for the scripts in this folder. Keys stay in memory.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

export const sdk = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { Asset, Keypair, Operation, TransactionBuilder, nativeToScVal, scValToNative, rpc, Horizon } = sdk;

export const record = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url)));
export const server = new rpc.Server(record.rpc);
export const horizon = new Horizon.Server(record.horizon);
export const passphrase = record.passphrase;
const EUR = new Asset(record.base.code, record.base.issuer);
const USDC = new Asset(record.quote.code, record.quote.issuer);
export const U = 10_000_000n;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const i128 = (n) => nativeToScVal(n, { type: "i128" });
export const u = (n, type) => nativeToScVal(n, { type });

export async function account() {
  const key = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${key.publicKey()}`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`friendbot ${res.status}`);
  return key;
}

/** Simulate, sign, send and wait. Retries the transient answers of a public RPC. */
export async function send(key, operation) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const source = await server.getAccount(key.publicKey());
      const built = new TransactionBuilder(source, { fee: "1000000", networkPassphrase: passphrase })
        .addOperation(operation)
        .setTimeout(60)
        .build();
      const tx = await server.prepareTransaction(built);
      tx.sign(key);
      const sent = await server.sendTransaction(tx);
      if (sent.status !== "PENDING") throw new Error(`send ${sent.status}`);
      const done = await server.pollTransaction(sent.hash, { attempts: 60 });
      if (done.status !== "SUCCESS") throw new Error(`${sent.hash} ${done.status}`);
      return { hash: sent.hash, value: done.returnValue && scValToNative(done.returnValue) };
    } catch (error) {
      last = error;
      await sleep(3000);
    }
  }
  throw last;
}

/** An account with some test euros and dollars, bought with friendbot XLM. */
export async function trader(euros = "20", dollars = "20") {
  const key = await account();
  const source = await horizon.loadAccount(key.publicKey());
  const buy = (asset, amount) =>
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "9000",
      destination: key.publicKey(),
      destAsset: asset,
      destAmount: amount,
    });
  const tx = new TransactionBuilder(source, { fee: "10000", networkPassphrase: passphrase })
    .addOperation(Operation.changeTrust({ asset: EUR }))
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(buy(EUR, euros))
    .addOperation(buy(USDC, dollars))
    .setTimeout(60)
    .build();
  tx.sign(key);
  await horizon.submitTransaction(tx);
  return key;
}
