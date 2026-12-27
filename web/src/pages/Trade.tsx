import { useCallback, useEffect, useState } from 'react';
import { Asset, Keypair } from '@stellar/stellar-sdk';
import { Book } from '../components/Book.tsx';
import { Clock, useNow } from '../components/Clock.tsx';
import { ContractLink, TxLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import * as a from '../lib/auction.ts';
import { balance, buyWithXlm, friendbot, keypairSigner, trust, type Sent, type Signer } from '../lib/chain.ts';
import { UNIT, fromDecimal } from '../lib/depth.ts';
import { UserError, explain } from '../lib/errors.ts';
import { money, price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';
import { connectWallet, disconnectWallet } from '../lib/wallet.ts';

const PAST = 12;
const WEEK = 6 * 86_400;

type Mine = a.Placed & { open: boolean };
type Past = { round: bigint; result: a.RoundResult };
type Note = { text: string; hash?: string; bad?: boolean };
type Wallet = { base: bigint | null; quote: bigint | null };

// a testnet-only key that lasts as long as the tab, so a reload does not lose the orders
const KEY = 'noon-throwaway';
const throwaway = () => {
  const secret = sessionStorage.getItem(KEY) ?? Keypair.random().secret();
  sessionStorage.setItem(KEY, secret);
  return keypairSigner(secret, 'Throwaway account');
};

const parse = (s: string) => {
  try {
    return fromDecimal(s);
  } catch {
    return 0n;
  }
};

export function Trade() {
  const [which, setWhich] = useState<'daily' | 'short'>('daily');
  const id = DEPLOYMENT?.[which];
  const { live, error, refresh } = useLive(id);
  const [signer, setSigner] = useState<Signer | null>(() => (sessionStorage.getItem(KEY) ? throwaway() : null));
  const [assets, setAssets] = useState<{ base: Asset; quote: Asset } | null>(null);
  const [held, setHeld] = useState<Wallet | null>(null);
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [past, setPast] = useState<Past[] | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<Note | null>(null);
  const [side, setSide] = useState(a.SELL);
  const [amount, setAmount] = useState('10');
  const [limit, setLimit] = useState('');
  const now = useNow();

  const config = live?.config;
  const round = live?.market.round;

  useEffect(() => {
    setAssets(null);
    if (config) a.assets(config).then(setAssets, () => setNote({ text: 'Could not read the token names.', bad: true }));
  }, [config?.base, config?.quote]);

  const load = useCallback(async () => {
    if (!id || !config || round === undefined) return;
    const rounds = Array.from({ length: PAST }, (_, i) => round - BigInt(i)).filter((r) => r >= 0n);
    const results = await Promise.all(rounds.map((r) => a.result(id, r)));
    setPast(results.flatMap((result, i) => (result ? [{ round: rounds[i], result }] : [])));
    if (!signer) return;
    const all = await a.orders(id, Math.max(Number(config.genesis), Date.now() / 1000 - WEEK));
    const own = all.filter((o) => o.owner === signer.address && !o.cancelled);
    setMine(await Promise.all(own.map(async (o) => ({ ...o, open: (await a.getOrder(id, o.owner, o.id)) !== null }))));
    if (assets) {
      const [base, quote] = await Promise.all([balance(config.base, signer.address), balance(config.quote, signer.address)]);
      setHeld({ base, quote });
    }
  }, [id, config, round, signer, assets]);
  useEffect(() => {
    void load().catch(() => setNote({ text: 'Testnet did not answer. Reload to try again.', bad: true }));
  }, [load]);

  const switchTo = (next: 'daily' | 'short') => {
    setWhich(next);
    setMine(null);
    setPast(null);
    setHeld(null);
    setLimit('');
    setNote(null);
  };

  async function act(label: string, fn: () => Promise<Sent | void>) {
    setBusy(label);
    setNote(null);
    try {
      const sent = await fn();
      refresh();
      await load();
      if (sent) setNote({ text: `${label}: done.`, hash: sent.hash });
      // RPC reads can trail the ledger by a few seconds, so read once more
      if (sent) setTimeout(() => void load().catch(() => {}), 6000);
    } catch (err) {
      setNote({ text: err instanceof UserError ? err.message : explain(err), hash: (err as UserError).hash, bad: true });
    } finally {
      setBusy('');
    }
  }

  const connect = () => act('Connect wallet', async () => setSigner(await connectWallet()));

  const fund = () =>
    act('Get test funds', async () => {
      await friendbot(signer!.address);
      await trust(signer!, [assets!.base, assets!.quote]);
      return buyWithXlm(signer!, [
        { asset: assets!.base, amount: '20' },
        { asset: assets!.quote, amount: '30' },
      ]);
    });

  const units = parse(amount);
  const shownLimit = limit || (live ? price(live.market.reference) : '');
  const limitUnits = parse(shownLimit);
  const phase = live?.market.phase;
  // a maker may take up to the whole other side, filled or not
  const other = live ? (side === a.BUY ? live.imbalance.sell_left : live.imbalance.buy_left) : 0n;
  const makerLeft = live ? other + live.imbalance.matched : 0n;
  const blocked = !live
    ? 'Reading the auction.'
    : phase === a.CLEAR
      ? 'This round is closed. Orders open with the next round.'
      : units < UNIT
        ? 'The smallest order is 1 euro.'
        : limitUnits <= 0n
          ? 'Enter a limit price.'
          : phase === a.IMBALANCE && units > makerLeft
            ? makerLeft === 0n
              ? 'Makers only: nothing is left to fill on this side.'
              : `Makers only: the order can be at most ${money(makerLeft)} euros.`
            : '';

  const ready = (r: bigint) => config && now > a.roundStart(config, r) + Number(config.order_secs + config.imbalance_secs) + 5;
  const cancellable = (r: bigint) => r === round && phase === a.ORDER;

  return (
    <>
      <div className="intro">
        <h1>Trade.</h1>
        <p>Send an order with your own testnet wallet, cancel it while orders are open, and claim your fill after the round.</p>
      </div>
      {!DEPLOYMENT ? (
        <p className="bad">{LOAD_ERROR}</p>
      ) : (
        <>
          <div className="actions switch">
            <button type="button" className="seg" aria-pressed={which === 'daily'} onClick={() => switchTo('daily')}>
              Daily auction
            </button>
            <button type="button" className="seg" aria-pressed={which === 'short'} onClick={() => switchTo('short')}>
              Short rounds
            </button>
            <ContractLink id={id!}>Contract</ContractLink>
          </div>

          <section className="panel" aria-labelledby="trade-book-h">
            <h2 id="trade-book-h">This round</h2>
            {!live ? (
              <p className="muted">{error || 'Reading the auction from testnet.'}</p>
            ) : (
              <>
                <Clock market={live.market} periodSecs={live.config.period_secs} />
                <Book live={live} />
              </>
            )}
          </section>

          <section className="panel" aria-labelledby="order-h">
            <h2 id="order-h">Your order</h2>
            {!signer ? (
              <div className="actions">
                <button type="button" className="btn primary" disabled={!!busy} onClick={connect}>
                  Connect wallet
                </button>
                <button type="button" className="btn" disabled={!!busy} onClick={() => setSigner(throwaway())}>
                  Use a throwaway account
                </button>
              </div>
            ) : (
              <>
                <p className="small">
                  <span className="hash">
                    {signer.address.slice(0, 6)}…{signer.address.slice(-6)}
                  </span>{' '}
                  {held &&
                    `holds ${held.base === null ? 'no' : money(held.base)} ${assets?.base.getCode()} and ${held.quote === null ? 'no' : money(held.quote)} ${assets?.quote.getCode()}. `}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      if (sessionStorage.getItem(KEY)) sessionStorage.removeItem(KEY);
                      else void disconnectWallet();
                      setSigner(null);
                      setMine(null);
                      setHeld(null);
                    }}
                  >
                    Disconnect
                  </button>
                </p>
                <button type="button" className="btn" disabled={!!busy || !assets} onClick={fund}>
                  Get test funds
                </button>
                <p className="muted small">Uses friendbot XLM to buy 20 TESTEUR and 30 USDC on the testnet exchange.</p>
              </>
            )}
            <form
              className="order"
              onSubmit={(e) => {
                e.preventDefault();
                void act('Order', () => a.placeOrder(signer!, id!, side, units, limitUnits));
              }}
            >
              <fieldset>
                <legend>I want to</legend>
                <button type="button" className="seg" aria-pressed={side === a.SELL} onClick={() => setSide(a.SELL)}>
                  Sell euros
                </button>
                <button type="button" className="seg" aria-pressed={side === a.BUY} onClick={() => setSide(a.BUY)}>
                  Buy euros
                </button>
              </fieldset>
              <label>
                Euros
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label>
                {side === a.SELL ? 'Lowest' : 'Highest'} USDC per euro
                <input inputMode="decimal" value={shownLimit} onChange={(e) => setLimit(e.target.value)} />
              </label>
              <button type="submit" className="btn primary" disabled={!signer || !!busy || !!blocked}>
                {busy === 'Order' ? 'Sending' : 'Send order'}
              </button>
            </form>
            <p className="muted small">
              {blocked ||
                (side === a.SELL
                  ? `Locks ${money(units)} euros until you claim.`
                  : `Locks up to ${money(a.buyCost(units, limitUnits))} USDC. What the price does not use comes back when you claim.`)}
              {live && ` This round accepts limits near ${price(live.market.min_price)} to ${price(live.market.max_price)}.`}
            </p>
          </section>

          <div aria-live="polite">
            {busy && <p className="muted">{busy}: waiting for testnet.</p>}
            {note && (
              <p className={note.bad ? 'bad' : 'ok'}>
                {note.text} {note.hash && <TxLink hash={note.hash} />}
              </p>
            )}
          </div>

          {signer && (
            <section className="panel" aria-labelledby="mine-h">
              <h2 id="mine-h">Your orders</h2>
              {!mine ? (
                <p className="muted">Reading your orders.</p>
              ) : mine.length === 0 ? (
                <p className="muted">No orders from this wallet in the last week.</p>
              ) : (
                <ul className="rows">
                  {mine.map((o) => (
                    <li key={String(o.id)}>
                      <span>
                        Round {String(o.round)}: {o.side === a.SELL ? 'sell' : 'buy'} {money(o.amount)} euros at limit {price(o.limit)}
                      </span>
                      {!o.open ? (
                        <span className="muted">claimed or cancelled</span>
                      ) : cancellable(o.round) ? (
                        <button type="button" className="btn" disabled={!!busy} onClick={() => act('Cancel', () => a.cancel(signer, id!, o.id))}>
                          Cancel
                        </button>
                      ) : ready(o.round) ? (
                        <button type="button" className="btn" disabled={!!busy} onClick={() => act('Claim', () => a.claim(signer, id!, o.id))}>
                          Claim
                        </button>
                      ) : (
                        <span className="muted">waiting for the round to end</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="panel" aria-labelledby="past-h">
            <h2 id="past-h">Past rounds</h2>
            {!past ? (
              <p className="muted">Reading past rounds.</p>
            ) : (
              <>
                {past.length === 0 && <p className="muted">No cleared round among the last {PAST}.</p>}
                <ul className="rows">
                  {past.map(({ round: r, result }) => (
                    <li key={String(r)}>
                      <span>Round {String(r)}</span>
                      <span>{result.matched > 0n ? `${money(result.matched)} euros at ${price(result.price)}` : 'no trade'}</span>
                    </li>
                  ))}
                </ul>
                {/* orders from an ended round wait here until anyone clears it */}
                {live && live.market.phase === a.CLEAR && !live.result && live.orders.some((o) => !o.cancelled) && (
                  <button
                    type="button"
                    className="btn"
                    disabled={!signer || !!busy}
                    onClick={() => act('Clear round', () => a.clear(signer!, id!, live.market.round))}
                  >
                    Clear round {String(live.market.round)}
                  </button>
                )}
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
