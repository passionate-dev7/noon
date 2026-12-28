import { useEffect, useState } from 'react';
import type { SizeRun } from '../config.ts';
import { CLEAR, ORDER, priceAt } from '../lib/auction.ts';
import { levels, meet } from '../lib/book.ts';
import { money, percent, price } from '../lib/format.ts';
import { STAGES, at, replay } from '../lib/replay.ts';
import { Book } from './Book.tsx';
import { ContractLink, TxLink } from './TxLink.tsx';

const LAST = STAGES - 1;
const HOLD_MS = 2600;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const exact = (v: bigint) => (Number(v) / 1e7).toFixed(7);
const euros = (v: bigint) => money(v).replace(/\.00$/, '');
const below = (bps: number) => `${bps / 100}% below the reference price`;

/** The recorded large sale played on the book: sealed, opened, three bids, one price. */
export function Replay({ run }: { run: SizeRun }) {
  const r = replay(run);
  // with reduced motion the whole round is on screen from the start and nothing plays by itself
  const [stage, setStage] = useState(() => (still() ? LAST : 0));
  const [playing, setPlaying] = useState(() => !still());
  useEffect(() => {
    if (!playing) return;
    if (stage === LAST) return setPlaying(false);
    const t = setTimeout(() => setStage(stage + 1), HOLD_MS);
    return () => clearTimeout(t);
  }, [playing, stage]);

  const show = (n: number) => {
    setPlaying(false);
    setStage(n);
  };
  const { orders, leftover } = at(r, stage);
  const market = { reference: r.reference, tick_bps: r.tickBps, phase: stage === LAST ? CLEAR : ORDER };
  const result = stage === LAST ? { price: r.price, matched: r.sold, reference: r.reference, tick_bps: r.tickBps } : null;
  const met = meet(levels(orders));
  const now = result ? r.price : met.matched > 0n ? priceAt(market, met.tick - 50) : r.reference;
  // the price scale runs from just under the seller's limit to just over the reference
  const low = r.seller.tick - 2;
  const place = (tick: number) => `${((tick - low) / (52 - low)) * 100}%`;
  const maker = (i: number) => `Maker ${'ABC'[i]}`;
  const steps = [
    { name: 'Sealed', says: `${money(r.bond)} USDC bond`, tx: r.sealTx },
    { name: 'Cutoff', says: `${euros(r.sold)} euros appear`, tx: r.seller.tx },
    ...r.bids.map((b, i) => ({ name: maker(i), says: `${euros(b.amount)} at ${b.under / 100}% below`, tx: b.tx })),
    { name: 'One price', says: exact(r.price), tx: r.clearTx },
  ];
  const telling = [
    `The sale is sealed. The public book is empty. The public sees a fingerprint of the order and a bond of ${money(r.bond)} USDC.`,
    `Ordering closes and the sale opens: ${euros(r.sold)} euros, at worst ${below(r.seller.under)}.`,
    ...r.bids.map((b, i) => `${maker(i)} bids for ${euros(b.amount)} euros at ${below(b.under)}.`),
    `The round clears. All ${euros(r.sold)} euros trade at one price.`,
  ];

  return (
    <section className="replay" aria-labelledby="replay-h">
      <div className="replay-head">
        <h1 id="replay-h">{euros(r.sold)} euros sold for {Math.round(Number(r.got) / 1e7).toLocaleString('en-US')} USDC</h1>
        <div className="actions">
          <button type="button" className="btn" disabled={stage === LAST} onClick={() => setPlaying(!playing)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setStage(0);
              setPlaying(true);
            }}
          >
            Play again
          </button>
        </div>
      </div>
      <p className="ours">
        One price for everyone: {price(r.price)}. A replay of our testnet round. Every account in it is ours, and we chose the bids. Recorded{' '}
        {run.run_at.slice(0, 10)}, on <ContractLink id={run.auction}>its own auction</ContractLink>.
      </p>
      <ol className="stages">
        {steps.map((s, i) => (
          <li key={s.name} className={i < stage ? 'done' : undefined}>
            <button type="button" aria-current={i === stage ? 'step' : undefined} onClick={() => show(i)}>
              <b>{s.name}</b> <span>{s.says}</span>
            </button>
            <TxLink hash={s.tx} />
          </li>
        ))}
      </ol>
      <div className="replay-body">
        <div>
          {stage === 0 && (
            <div className="envelope">
              <strong>Sealed order</strong>
              <dl>
                <dt>Side</dt>
                <dd>hidden</dd>
                <dt>Size</dt>
                <dd>hidden</dd>
                <dt>Limit</dt>
                <dd>hidden</dd>
                <dt>Bond, public</dt>
                <dd>{money(r.bond)} USDC</dd>
              </dl>
            </div>
          )}
          <Book live={{ market, result, orders, sealed: stage === 0 ? [{ bond: r.bond }] : [] }} />
          <div className="fixed">
            <h3>Whoever bids, the contract holds this</h3>
            <ul>
              <li>Nobody is filled worse than their own limit.</li>
              <li>Everyone who trades gets one price.</li>
              <li>A sealed order's side, size and limit stay hidden until ordering closes. Its bond only shows how big the order could be at most.</li>
            </ul>
          </div>
        </div>
        <div>
          <p className="telling" aria-live="polite">
            {telling[stage]}
          </p>
          <p className="meter">
            <span>Left to fill</span> <strong>{leftover === null ? 'hidden' : `${euros(leftover)} euros`}</strong>
            <span className="track" aria-hidden="true">
              <i style={{ width: leftover === null ? 0 : `${Number((leftover * 100n) / r.sold)}%` }} />
            </span>
          </p>
          <p className={result ? 'landed cleared' : 'landed'}>
            <strong>{exact(now)}</strong>{' '}
            <span>{result ? 'USDC per euro, one price for everyone' : met.matched > 0n ? 'USDC per euro if it closed now' : 'reference price, nothing matched'}</span>
          </p>
          <div className="scale" aria-hidden="true">
            <s style={{ left: place(r.seller.tick) }}>seller's limit</s>
            <s style={{ left: place(50) }}>reference</s>
            <i style={{ left: place(result || met.matched > 0n ? met.tick : 50) }} />
          </div>
          {result && (
            <dl className="versus">
              <div>
                <dt>This testnet round, with bids we chose</dt>
                <dd>
                  <strong>{percent(r.lost)}</strong> below the mainnet rate, {money(r.got)} USDC
                </dd>
              </div>
              <div>
                <dt>The same size on mainnet, quoted that day</dt>
                <dd>
                  <strong>{percent(r.mainnetLost)}</strong> below, {money(r.mainnet)} USDC
                </dd>
              </div>
            </dl>
          )}
          {result && (
            <p className="muted small">
              Measured from {price(r.reference)}, the mainnet rate for 100 EURC at ledger {run.reference.mainnet_ledgers[0]}. Venues: Stellar order
              book and pools, Aquarius, Soroswap, Phoenix.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
