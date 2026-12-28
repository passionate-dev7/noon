import { useEffect, useState } from 'react';
import type { SizeRun } from '../config.ts';
import { CLEAR, ORDER, priceAt } from '../lib/auction.ts';
import { levels, meet } from '../lib/book.ts';
import { money, percent, price } from '../lib/format.ts';
import { STAGES, at, replay } from '../lib/replay.ts';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Book } from './Book.tsx';
import { PageHead, Row, Seg, Status, Steps, Ticket } from './site.tsx';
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

  const items = steps.map((s, i) => ({
    key: s.name,
    state: (i < stage ? 'done' : i === stage ? 'now' : 'next') as 'done' | 'now' | 'next',
    title: (
      <button type="button" aria-current={i === stage ? 'step' : undefined} onClick={() => show(i)} className="-mb-1 min-h-11 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:underline max-sm:-mt-2.5 sm:-mt-1 sm:min-h-0 sm:py-1">
        {s.name}
      </button>
    ),
    note: s.says,
    aside: <TxLink hash={s.tx} />,
  }));
  const bar = leftover === null ? 0 : Number((leftover * 100n) / r.sold);
  return (
    <>
      <PageHead title={`${euros(r.sold)} euros sold for ${Math.round(Number(r.got) / 1e7).toLocaleString('en-US')} USDC`}>
        One price for everyone: {price(r.price)}. A replay of our testnet round. Every account in it is ours, and we chose the bids. Recorded {run.run_at.slice(0, 10)}, on{' '}
        <ContractLink id={run.auction}>its own auction</ContractLink>.
      </PageHead>
      <div className="mt-10 grid items-start gap-x-12 gap-y-10 lg:grid-cols-[300px_1fr]">
        <nav aria-label="Steps of the round" className="max-lg:order-2">
          <Steps items={items} />
        </nav>
        <div className="grid min-w-0 gap-6">
          <div role="group" aria-label="Step of the round" className="grid grid-cols-6 gap-1.5 lg:hidden">
            {steps.map((s, i) => (
              <Seg key={s.name} aria-pressed={i === stage} aria-label={`Step ${i + 1}, ${s.name}`} onClick={() => show(i)} className="px-0">
                {i + 1}
              </Seg>
            ))}
          </div>
          <Ticket
            id="replay-h"
            title={steps[stage].name}
            aside={<Status tone={result ? 'good' : playing ? 'warn' : 'idle'}>{result ? 'Cleared' : playing ? 'Playing' : 'Paused'}</Status>}
          >
            <p className="text-[17px] leading-7" aria-live="polite">
              {telling[stage]}
            </p>
            <dl className="mt-6 grid gap-2.5 border-t pt-5">
              <Row label="Left to fill">{leftover === null ? 'hidden' : `${euros(leftover)} euros`}</Row>
            </dl>
            <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <i className="block h-full rounded-full bg-foreground transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${bar}%` }} />
            </div>
            <p className="mt-6 text-[26px] leading-8 font-semibold tracking-[-0.02em] tabular-nums">
              {exact(now)}{' '}
              <span className="block text-[15px] font-normal tracking-normal text-muted-foreground sm:inline">
                {result ? 'USDC per euro, one price for everyone' : met.matched > 0n ? 'USDC per euro if it closed now' : 'reference price, nothing matched'}
              </span>
            </p>
            <div className="relative mx-10 mt-6 mb-14 h-px bg-border" aria-hidden="true">
              <span className="absolute top-2 -translate-x-1/2 text-[13px] whitespace-nowrap text-muted-foreground" style={{ left: place(r.seller.tick) }}>
                seller's limit
              </span>
              <span className="absolute top-2 -translate-x-1/2 text-[13px] whitespace-nowrap text-muted-foreground" style={{ left: place(50) }}>
                reference
              </span>
              <i
                className="absolute -top-1.5 size-3 -translate-x-1/2 rounded-full bg-brand ring-4 ring-brand-soft transition-[left] duration-500 ease-out motion-reduce:transition-none"
                style={{ left: place(result || met.matched > 0n ? met.tick : 50) }}
              />
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" size="lg" disabled={stage === LAST} onClick={() => setPlaying(!playing)}>
                {playing ? <Pause /> : <Play />}
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                onClick={() => {
                  setStage(0);
                  setPlaying(true);
                }}
              >
                <RotateCcw /> Play again
              </Button>
            </div>
            {result && (
              <>
                <dl className="mt-6 grid gap-2.5 border-t pt-5">
                  <Row label="This testnet round, with bids we chose">
                    <strong className="font-semibold">{percent(r.lost)}</strong> below the mainnet rate, {money(r.got)} USDC
                  </Row>
                  <Row label="The same size on mainnet, quoted that day">
                    <strong className="font-semibold">{percent(r.mainnetLost)}</strong> below, {money(r.mainnet)} USDC
                  </Row>
                </dl>
                <p className="mt-4 text-sm leading-6 text-muted-foreground">
                  Measured from {price(r.reference)}, the mainnet rate for 100 EURC at ledger {run.reference.mainnet_ledgers[0]}. Venues: Stellar order book and pools, Aquarius,
                  Soroswap, Phoenix.
                </p>
              </>
            )}
          </Ticket>
          {stage === 0 && (
            <div className="rounded-2xl border border-dashed bg-muted/70 px-5 py-4 sm:px-6">
              <h3 className="font-sans text-[15px] font-semibold">Sealed order</h3>
              <dl className="mt-3 grid gap-2.5">
                <Row label="Side">hidden</Row>
                <Row label="Size">hidden</Row>
                <Row label="Limit">hidden</Row>
                <Row label="Bond, public">{money(r.bond)} USDC</Row>
              </dl>
            </div>
          )}
          <Ticket id="replay-book-h" title="Orders in the round" flat>
            <Book live={{ market, result, orders, sealed: stage === 0 ? [{ bond: r.bond }] : [] }} />
          </Ticket>
          <section aria-labelledby="fixed-h" className="rounded-2xl border bg-card px-5 py-5 sm:px-6">
            <h3 id="fixed-h" className="font-sans text-[17px] font-semibold">
              Whoever bids, the contract holds this
            </h3>
            <ul className="mt-3 grid gap-2 text-[15px] leading-6 text-muted-foreground">
              <li>Nobody is filled worse than their own limit.</li>
              <li>Everyone who trades gets one price.</li>
              <li>A sealed order's side, size and limit stay hidden until ordering closes. Its bond only shows how big the order could be at most.</li>
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
