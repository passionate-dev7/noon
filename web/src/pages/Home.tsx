import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Equal, Lock, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Book } from '../components/Book.tsx';
import { Clock } from '../components/Clock.tsx';
import { Impact } from '../components/Impact.tsx';
import { RECORDED, RECORDED_SIZE, stamp } from '../components/recorded.ts';
import { Notice, Row, SectionHead, Seg, Status, Ticket, Wrap } from '../components/site.tsx';
import { TokenPill } from '../components/Token.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { CLEAR } from '../lib/auction.ts';
import { UNIT, readDepthShared } from '../lib/depth.ts';
import { PHASES, clock, local, phaseAt, roundDay } from '../lib/day.ts';
import { money, percent, price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';
import { STAGES, at, replay } from '../lib/replay.ts';
import { Link } from '../router.tsx';

const SIZES = [1000, 10_000, 50_000, 100_000, 250_000];

type Quote = { loss: number; out: bigint; at: string };

const run = DEPLOYMENT?.sizeRun;
const r = run && replay(run);
const recorded = RECORDED;

/** What mainnet pays for a size now. The figures stay blank until they are read, and the recorded 100,000 euro read only stands in when mainnet is silent. */
function Order() {
  const [size, setSize] = useState(RECORDED_SIZE);
  // the first answer for a size stays, so a figure never changes under the reader
  const known = useRef(new Map<number, Quote>());
  const [, again] = useState(0);
  const [failed, setFailed] = useState<number | null>(null);
  const [slow, setSlow] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const shown = known.current.get(size);
  useEffect(() => {
    if (known.current.has(size)) return;
    let stale = false;
    const show = (q: Quote) => {
      if (known.current.has(size)) return;
      known.current.set(size, q);
      setFailed(null);
      setSlow(null);
      again((n) => n + 1);
    };
    const fall = (broken: boolean) => () => {
      if (size === RECORDED_SIZE && recorded) show(recorded);
      else if (!stale) (broken ? setFailed : setSlow)(size);
    };
    const late = setTimeout(fall(false), 10_000);
    readDepthShared(BigInt(size) * UNIT).then((d) => show({ loss: d.loss, out: d.split.out, at: d.readAt }), fall(true));
    return () => {
      stale = true;
      clearTimeout(late);
    };
  }, [size, attempt]);
  const retry = (
    <button
      type="button"
      className="min-h-11 text-foreground underline decoration-border underline-offset-4"
      onClick={() => {
        known.current.delete(size);
        setFailed(null);
        setSlow(null);
        setAttempt((n) => n + 1);
      }}
    >
      Try again
    </button>
  );
  const well = 'flex items-center justify-between gap-3 rounded-lg border bg-muted px-4 py-4';
  const num = 'mt-1 block text-[30px] leading-9 font-semibold tracking-[-0.02em] text-foreground tabular-nums';
  return (
    <Ticket
      id="order-h"
      title="Sell euros on Stellar today"
      aside={<Status tone={shown ? (shown === recorded ? 'warn' : 'good') : 'idle'}>{shown ? (shown === recorded ? 'Recorded read' : 'Read live') : failed === size ? 'No answer' : 'Reading mainnet'}</Status>}
    >
      <div className="relative grid gap-2">
        <div className={well}>
          <div className="min-w-0 text-sm text-muted-foreground">
            You sell
            <output className={num}>{size.toLocaleString('en-US')}</output>
          </div>
          <TokenPill code="EURC" />
        </div>
        <span aria-hidden="true" className="absolute top-1/2 left-1/2 grid size-9 -translate-1/2 place-items-center rounded-lg border bg-card">
          <ArrowDown className="size-4" />
        </span>
        <div className={well} aria-live="polite" aria-busy={!shown}>
          <div className="min-w-0 flex-1 text-sm text-muted-foreground">
            Mainnet pays
            {shown ? <output className={num}>{money(shown.out)}</output> : <Skeleton className="mt-2 mb-1 h-7 w-40" />}
          </div>
          <TokenPill code="USDC" />
        </div>
      </div>
      <Impact read={shown ?? null} />
      <div role="group" aria-label="Size in euros" className="mt-4 grid grid-cols-5 gap-2">
        {SIZES.map((s) => (
          <Seg key={s} aria-pressed={s === size} aria-label={`${s.toLocaleString('en-US')} euros`} onClick={() => setSize(s)} className="px-0">
            {s / 1000}k
          </Seg>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">
        {shown ? (
          shown === recorded ? (
            <>
              Recorded read, {stamp(shown.at)}. Mainnet did not answer just now. {retry}
            </>
          ) : (
            <>Read from mainnet {stamp(shown.at)}.</>
          )
        ) : failed === size ? (
          <>
            Mainnet did not answer. {retry}
          </>
        ) : slow === size ? (
          'Mainnet is slow today. Still reading.'
        ) : (
          'Reading mainnet now.'
        )}
      </p>
      <Button asChild size="lg" variant="outline" className="mt-5 w-full">
        <Link to="/cost">
          Check another size <ArrowRight />
        </Link>
      </Button>
    </Ticket>
  );
}

/** The phases of the auction day, as a hairline timeline with the one running now marked. */
function Day() {
  const [now, setNow] = useState(() => (Date.now() / 3_600_000) % 24);
  useEffect(() => {
    const t = setInterval(() => setNow((Date.now() / 3_600_000) % 24), 30_000);
    return () => clearInterval(t);
  }, []);
  const live = phaseAt(now);
  return (
    <ol className="grid gap-0 border-l md:grid-cols-4 md:border-t md:border-l-0">
      {PHASES.map((p, i) => (
        <li key={p.name} className="relative pt-0 pb-8 pl-6 md:pt-6 md:pr-8 md:pb-0 md:pl-0">
          <span
            aria-hidden="true"
            className={`absolute top-1 -left-[5px] size-2.5 rounded-full md:-top-[5px] md:left-0 ${i === live ? 'bg-brand ring-4 ring-brand-soft' : 'bg-border'}`}
          />
          <p className="text-[15px] font-semibold tabular-nums">
            {clock(p.from)} UTC
            {i === live && <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 text-[13px] font-medium">Now</span>}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {i ? '' : 'The day before, '}
            {local(p.from)} your time
          </p>
          <h3 className="mt-3 font-sans text-[17px] font-semibold">{p.name}</h3>
          <p className="mt-1 max-w-[34ch] text-[15px] leading-6 text-muted-foreground">{p.says}</p>
        </li>
      ))}
    </ol>
  );
}

const HOLDS = [
  { icon: ShieldCheck, name: 'Your limit is your limit', says: 'Nobody is filled worse than the price they set.' },
  { icon: Equal, name: 'One price for all', says: 'The first order and the last one trade at the same number.' },
  { icon: Lock, name: 'Sealed until the cutoff', says: 'Side, size and limit stay hidden until ordering closes. The bond only shows how big the order could be at most.' },
];

export function Home() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  if (!DEPLOYMENT || !r || !recorded) return <Wrap className="py-24"><Notice tone="bad">{LOAD_ERROR}</Notice></Wrap>;
  const { orders } = at(r, STAGES - 1);
  const empty = !!live && live.orders.every((o) => o.cancelled);
  return (
    <>
      <Wrap className="grid items-start gap-x-14 gap-y-12 pt-14 pb-20 lg:grid-cols-[1fr_470px] lg:pt-20 lg:pb-24">
        <div className="lg:pt-20">
          <h1 className="text-[44px] leading-[1.08] font-normal tracking-[-0.02em] text-balance sm:text-[56px] lg:text-[60px]">One price for the euro. Every noon.</h1>
          <p className="mt-6 max-w-[44ch] text-lg leading-[1.6] text-muted-foreground">One auction a day on Stellar, at 12:00 UTC. Everyone who trades gets the same price.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/try">
                Play a whole round <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/how-it-works">How it works</Link>
            </Button>
          </div>
          <p className="mt-8 max-w-[44ch] text-[15px] leading-6 text-muted-foreground">
            The card shows what a sale loses on Stellar mainnet today. Noon puts big sales into one auction, where makers bid for them.{' '}
            <Link to="/replay" className="text-foreground underline decoration-border underline-offset-4">
              Watch 100,000 test euros clear.
            </Link>
          </p>
        </div>
        <div className="grid gap-4">
          <Order />
          <Ticket id="daily-h" title="Daily auction, testnet" flat aside={<Status tone={live ? 'good' : 'idle'}>{live ? 'Testnet, live' : 'Reading testnet'}</Status>}>
            {live ? <Clock market={live.market} periodSecs={live.config.period_secs} /> : <p className="text-[15px] text-muted-foreground">{error || 'Reading the auction from testnet.'}</p>}
          </Ticket>
        </div>
      </Wrap>

      <section className="border-t bg-muted/60 py-20 lg:py-24" aria-labelledby="day-h">
        <Wrap>
          <SectionHead id="day-h" title="Order all day. One price at 12:00.">
            Orders come in all day. Makers bid on what is left. At 12:00 UTC every order that trades gets one price.
          </SectionHead>
          <Day />
        </Wrap>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="met-h">
        <Wrap className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1fr_560px]">
          <div>
            <h2 id="met-h" className="text-[28px] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[34px]">
              One big sale, three bids, one price
            </h2>
            <p className="mt-4 max-w-[48ch] text-[17px] leading-7 text-muted-foreground">
              {money(r.sold).replace('.00', '')} test euros traded at that price in a recorded testnet round. Every account was ours and we chose the bids.
            </p>
            <dl className="mt-7 grid max-w-[420px] gap-2.5 border-t pt-5">
              <Row label="One price for everyone" strong>
                {price(r.price)} USDC
              </Row>
              <Row label="Euros traded">{money(r.sold).replace('.00', '')}</Row>
            </dl>
            <Button asChild size="lg" className="mt-7">
              <Link to="/replay">
                Play it step by step <ArrowRight />
              </Link>
            </Button>
          </div>
          <Ticket id="rec-h" title="Orders in the recorded round" aside={<Status tone="good">Cleared</Status>} flat>
            <Book
              live={{
                market: { reference: r.reference, tick_bps: r.tickBps, phase: CLEAR },
                result: { price: r.price, matched: r.sold, reference: r.reference, tick_bps: r.tickBps },
                orders,
              }}
            />
          </Ticket>
        </Wrap>
      </section>

      <section className="border-t bg-muted/60 py-20 lg:py-24" aria-labelledby="holds-h">
        <Wrap>
          <SectionHead id="holds-h" title="Whoever bids, the contract holds this" />
          <ul className="overflow-hidden rounded-2xl border bg-card">
            {HOLDS.map((h) => (
              <li key={h.name} className="flex items-start gap-4 border-b px-5 py-5 last:border-0 sm:px-6">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted">
                  <h.icon aria-hidden="true" className="size-5" />
                </span>
                <div className="grid flex-1 gap-x-8 md:grid-cols-[300px_1fr]">
                  <h3 className="font-sans text-base font-semibold">{h.name}</h3>
                  <p className="text-[15px] leading-6 text-muted-foreground">{h.says}</p>
                </div>
              </li>
            ))}
          </ul>
        </Wrap>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="now-h">
        <Wrap className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1fr_560px]">
          <div>
            <h2 id="now-h" className="text-[28px] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[34px]">
              The round that is running
            </h2>
            {live && live.market.last_trade_round != null && (
              <p className="mt-4 text-[17px] leading-7 text-muted-foreground">
                Last price: <strong className="font-semibold text-foreground tabular-nums">{price(live.market.last_price)}</strong>, set on {roundDay(live.config, live.market.last_trade_round)}.
              </p>
            )}
            <div className="mt-7 flex flex-wrap gap-3">
              <Button asChild size="lg">
                <Link to="/rounds">See the book</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/trade">Send an order</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/agent">Let an agent sell</Link>
              </Button>
            </div>
          </div>
          <Ticket id="live-h" title="Orders in this round" aside={<Status tone={live ? 'good' : 'idle'}>{live ? 'Testnet, live' : 'Reading testnet'}</Status>} flat>
            {!live ? (
              <p className="text-[15px] text-muted-foreground">{error || 'Reading the auction from testnet.'}</p>
            ) : empty && !live.sealed.length ? (
              <p className="text-[15px] text-muted-foreground">No orders yet in this round.</p>
            ) : (
              <Book live={live} />
            )}
          </Ticket>
        </Wrap>
      </section>
    </>
  );
}
