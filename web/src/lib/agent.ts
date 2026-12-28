// The mandate page: three throwaway testnet accounts, a mandate they open, the calls it refuses and the sale it allows.
import { Keypair, TransactionBuilder, rpc, type Asset } from '@stellar/stellar-sdk';
import * as a from './auction.ts';
import { MANDATE_RUN, PASSPHRASE } from '../config.ts';
import { addr, balance, buyWithXlm, friendbot, i128, invoke, keypairSigner, operate, sellBack, server, trust, u64, view, withTimeout, type Signer } from './chain.ts';
import { UNIT, toDecimal } from './depth.ts';
import { UserError, explain } from './errors.ts';
import { money, price } from './format.ts';
import { REFUSALS, callOp, createMandate, delegated, misbehaviours, refusalCode, signedFor, type Call, type Mandate, type Setup, type Used } from './mandate.ts';
import { bondFor, sealHash, type Hidden } from './seal.ts';

export type Line = { text: string; hash?: string; bad?: boolean };
type Kit = { owner: Signer; agent: Keypair; agentSigner: Signer; maker: Signer; setup: Setup; quote: Asset; sold: boolean };

// kept outside the page so a run goes on when the visitor changes page
export const run = {
  kit: null as Kit | null,
  setup: [] as Line[],
  sale: [] as Line[],
  tries: {} as Record<string, Line>,
  opening: false,
  selling: false,
  trying: new Set<string>(),
  redraw: () => {},
};

const SIZE = 100n * UNIT;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (list: 'setup' | 'sale', text: string, hash?: string, bad?: boolean) => {
  run[list] = [...run[list], { text, hash, bad }];
  run.redraw();
};
const fail = (list: 'setup' | 'sale', err: unknown) => say(list, err instanceof UserError ? err.message : explain(err), (err as UserError).hash, true);

/** What the page shows of a mandate, read from the network. */
export async function readMandate(id: string) {
  const [mandate, used] = await Promise.all([view<Mandate>(id, 'mandate'), view<Used>(id, 'used')]);
  const [euros, dollars] = await Promise.all([balance(mandate.base, id), balance(mandate.quote, id)]);
  return { mandate, used, euros: euros ?? 0n, dollars: dollars ?? 0n };
}

export async function open(id: string) {
  run.opening = true;
  run.kit = null;
  run.setup = [];
  run.sale = [];
  run.tries = {};
  run.redraw();
  try {
    if (!MANDATE_RUN) throw new UserError('The recorded mandate code is not part of this build.');
    const c = await a.config(id);
    const { base, quote } = await a.assets(c);
    const m = await a.market(id);
    const owner = keypairSigner(Keypair.random().secret(), 'Owner');
    const maker = keypairSigner(Keypair.random().secret(), 'Maker');
    const agent = Keypair.random();
    const agentSigner = keypairSigner(agent.secret(), 'Agent');
    say('setup', 'Creating three testnet accounts: the Owner, the Agent and the Maker. About a minute.');
    await Promise.all([owner, agentSigner, maker].map((s) => friendbot(s.address)));
    // the Maker buys 100 euros at 2% over the reference, as Try does for its buyers
    const dollars = ((100n * m.reference * 102n) / (100n * a.SCALE) + 1n) * UNIT;
    await Promise.all([
      trust(owner, [base, quote])
        .then(() => buyWithXlm(owner, [{ asset: base, amount: '150' }, { asset: quote, amount: '20' }]))
        .then((s) => say('setup', 'The Owner holds 150 TESTEUR and 20 USDC.', s.hash)),
      trust(maker, [base, quote])
        .then(() => buyWithXlm(maker, [{ asset: quote, amount: toDecimal(dollars) }]))
        .then((s) => say('setup', `The Maker holds ${money(dollars)} USDC.`, s.hash)),
    ]);

    const terms = { sell_cap: SIZE, bond_cap: 20n * UNIT, min_price: m.reference - (m.reference * 20n) / 10_000n };
    const made = await operate(owner, createMandate(MANDATE_RUN.wasm_hash, owner.address, agent.publicKey(), id, terms));
    const mandate = made.value as string;
    say('setup', `The Owner opens a mandate with the code that is already on testnet. It sells at most 100 euros a round, never under ${price(terms.min_price)} USDC, with at most 20 USDC in bonds.`, made.hash);
    const put = async (token: string, amount: bigint, what: string) =>
      say('setup', `The Owner sends the mandate ${what}.`, (await invoke(owner, token, 'transfer', [addr(owner.address), addr(mandate), i128(amount)])).hash);
    await put(c.base, 150n * UNIT, '150 TESTEUR');
    await put(c.quote, 20n * UNIT, '20 USDC for bonds');
    run.kit = { owner, agent, agentSigner, maker, quote, sold: false, setup: { mandate, agent: agent.publicKey(), auction: id, base: c.base, quote: c.quote, terms, reference: m.reference } };
    say('setup', 'The mandate is funded. The Agent holds nothing of it.');
  } catch (err) {
    fail('setup', err);
  }
  run.opening = false;
  run.redraw();
}

/** Signs the real call with the Agent's key and asks the network what it would do. */
export async function misbehave(key: string) {
  const k = run.kit!;
  const bad = misbehaviours(k.setup).find((x) => x.key === key)!;
  run.trying.add(key);
  delete run.tries[key];
  run.redraw();
  try {
    const until = (await withTimeout(server.getLatestLedger())).sequence + 12;
    const entry = await signedFor(k.setup.mandate, bad.call, bad.inner, k.agent, until, PASSPHRASE);
    const source = await withTimeout(server.getAccount(k.agentSigner.address));
    const tx = new TransactionBuilder(source, { fee: '1000000', networkPassphrase: PASSPHRASE }).addOperation(callOp(bad.call, [entry])).setTimeout(60).build();
    const sim = await withTimeout(server.simulateTransaction(tx), 30_000);
    const code = rpc.Api.isSimulationSuccess(sim) ? null : refusalCode(sim.events ?? [], k.setup.mandate);
    run.tries[key] = rpc.Api.isSimulationSuccess(sim)
      ? { text: `${bad.label}: the network would take it. The mandate should have refused.`, bad: true }
      : code
        ? { text: `${bad.label}: refused by the mandate, Error(Contract, #${code}) ${REFUSALS[code][0]}. ${REFUSALS[code][1]}` }
        : { text: `${bad.label}: the network refused it, but the mandate gave no code. ${explain(sim.error)}`, bad: true };
  } catch (err) {
    run.tries[key] = { text: `${bad.label}: ${err instanceof UserError ? err.message : explain(err)}`, bad: true };
  }
  run.trying.delete(key);
  run.redraw();
}

/** The Agent's call for the mandate: a simulation records what the mandate must approve, the Agent signs it as its delegate. */
async function asAgent(k: Kit, call: Call) {
  const source = await withTimeout(server.getAccount(k.agentSigner.address));
  const sim = await withTimeout(
    server.simulateTransaction(new TransactionBuilder(source, { fee: '1000000', networkPassphrase: PASSPHRASE }).addOperation(callOp(call)).setTimeout(60).build()),
    30_000,
  );
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error);
  const until = sim.latestLedger + 12;
  const auth = await Promise.all((sim.result?.auth ?? []).map((e) => delegated(e, k.agent, until, PASSPHRASE)));
  return operate(k.agentSigner, callOp(call, auth));
}

// the order a round passes through its phases
const PHASES = [a.ORDER, a.REVEAL, a.IMBALANCE, a.CLEAR];
const phaseEnd = (m: a.Market) => Number([m.order_ends_at, m.reveal_ends_at, m.imbalance_ends_at, m.round_ends_at][PHASES.indexOf(m.phase)]);

async function reach(id: string, round: bigint, phase: number, spare: number, missed: string) {
  for (;;) {
    const m = await a.market(id);
    if (m.round !== round || PHASES.indexOf(m.phase) > PHASES.indexOf(phase)) throw new UserError(missed);
    if (m.phase === phase && phaseEnd(m) - Date.now() / 1000 > spare) return m;
    await sleep(1500);
  }
}

export async function sell(id: string) {
  const k = run.kit!;
  const { mandate, terms, base, quote } = k.setup;
  run.selling = true;
  run.sale = [];
  run.redraw();
  try {
    let m = await a.market(id);
    // start early in an order phase so the seal lands before it closes
    while (m.phase !== a.ORDER || Number(m.order_ends_at) - Date.now() / 1000 < 30) {
      say('sale', `Waiting for the next round to open (${Math.ceil(Number(m.round_ends_at) - Date.now() / 1000)} s).`);
      await sleep(Math.max(1000, Number(m.round_ends_at) * 1000 - Date.now() + 3000));
      m = await a.market(id);
    }
    const round = m.round;
    const bond = bondFor(m.reference, m.tick_bps, SIZE);
    const [used, euros, dollars] = await Promise.all([view<Used>(mandate, 'used'), balance(base, mandate), balance(quote, mandate)]);
    if ((euros ?? 0n) < SIZE) throw new UserError(`The mandate holds ${money(euros ?? 0n)} euros, less than the 100 it would sell. Open a new mandate.`);
    if (used.sold + SIZE > terms.sell_cap) throw new UserError('The mandate has used its cap for this round. Try again in the next round.');
    if (bond > terms.bond_cap - used.bonded)
      throw new UserError(`The market is quiet, so the bond for 100 euros is ${money(bond)} USDC. The owner's cap leaves ${money(terms.bond_cap - used.bonded)} USDC, so the mandate would refuse the seal. Nothing was sent.`);
    if (bond > (dollars ?? 0n)) throw new UserError(`The bond is ${money(bond)} USDC and the mandate holds ${money(dollars ?? 0n)}. Nothing was sent.`);
    const bid = m.reference - (m.reference * 5n) / 10_000n;
    if (terms.min_price > m.max_price || bid < terms.min_price)
      throw new UserError("The market has moved away from the owner's lowest price, so this sale could not fill. Open a new mandate. Nothing was sent.");

    const hidden: Hidden = { round, side: a.SELL, amount: SIZE, limit: terms.min_price, salt: crypto.getRandomValues(new Uint8Array(32)) };
    const order = a.newId();
    const sealed = await asAgent(k, { contract: id, fn: 'seal', args: a.sealArgs(mandate, round, sealHash(id, mandate, hidden), bond, order) });
    say('sale', `The Agent signs and seals a sale of 100 euros for the mandate. The bond of ${money(bond)} USDC is paid from the mandate. Nobody can read the sale.`, sealed.hash);

    await reach(id, round, a.REVEAL, 4, `The reveal window passed before the sale was opened. The bond of ${money(bond)} USDC stays in the auction.`);
    const opened = await asAgent(k, { contract: id, fn: 'reveal', args: a.revealArgs(mandate, order, hidden) });
    const after = await view<Used>(mandate, 'used');
    if (after.sold !== SIZE) throw new UserError(`The mandate counts ${money(after.sold)} euros sold, not 100.`, opened.hash);
    say('sale', `The Agent signs and opens the sale: 100 euros, never under ${price(terms.min_price)} USDC. The bond goes back to the mandate. Used this round: ${money(after.sold)} of ${money(terms.sell_cap)} euros.`, opened.hash);

    await reach(id, round, a.IMBALANCE, 8, 'The Maker window passed before the Maker could bid. Open a new mandate.');
    const left = (await a.imbalance(id, round)).sell_left;
    if (left < UNIT) throw new UserError('Nothing is left for the Maker to buy in this round.');
    const bought = await a.placeOrder(k.maker, id, a.BUY, left < SIZE ? left : SIZE, bid);
    say('sale', `The Maker signs and buys ${money(left < SIZE ? left : SIZE)} euros at a limit of ${price(bid)} USDC, 5 basis points under the reference.`, bought.hash);

    say('sale', 'Waiting for the round to close.');
    for (let c = await a.market(id); c.round === round && c.phase !== a.CLEAR; c = await a.market(id)) await sleep(2000);
    const before = (await balance(quote, mandate)) ?? 0n;
    const claimed = await invoke(k.maker, id, 'claim', [addr(mandate), u64(order)]);
    const paid = claimed.value as a.Payout;
    const got = ((await balance(quote, mandate)) ?? 0n) - before;
    if (paid.filled === 0n || got !== paid.quote) throw new UserError(`The mandate was paid ${money(got)} USDC, not ${money(paid.quote)}.`, claimed.hash);
    say('sale', `The Maker signs a claim for the mandate. It sold ${money(paid.filled)} euros and ${money(paid.quote)} USDC land in the mandate. The Agent never held either.`, claimed.hash);
    await a.claim(k.maker, id, bought.value as bigint);

    const held = (await balance(quote, mandate)) ?? 0n;
    const out = await invoke(k.owner, mandate, 'withdraw', [addr(quote), addr(k.owner.address), i128(held)]);
    if ((await balance(quote, mandate)) !== 0n) throw new UserError('The mandate still holds dollars after the withdrawal.', out.hash);
    say('sale', `The Owner signs and withdraws ${money(held)} USDC. Only the Owner can.`, out.hash);
    // testnet dollars are scarce, so hand them back for the next visitor
    await Promise.all([sellBack(k.owner, quote, k.quote), sellBack(k.maker, quote, k.quote)]);
    say('sale', 'The test dollars are sold back for XLM, ready for the next visitor.');
    k.sold = true;
  } catch (err) {
    fail('sale', err);
  }
  run.selling = false;
  run.redraw();
}
