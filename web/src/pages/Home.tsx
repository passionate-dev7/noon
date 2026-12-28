import { useEffect, useState } from 'react';
import { Book } from '../components/Book.tsx';
import { Clock } from '../components/Clock.tsx';
import { Day } from '../components/Day.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { CLEAR } from '../lib/auction.ts';
import { UNIT, readDepth } from '../lib/depth.ts';
import { money, percent, price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';
import { STAGES, at, replay } from '../lib/replay.ts';
import { Link } from '../router.tsx';

const SIZE = 100_000n * UNIT;

type Quote = { loss: number; out: bigint; at: string };

/** What mainnet quotes now. The number stays blank until it is read, and the recorded one only stands in when mainnet is silent. */
function Loss({ recorded }: { recorded: Quote }) {
  const [shown, setShown] = useState<Quote | null>(null);
  useEffect(() => {
    // the first answer stays, so the number never changes under the reader
    const show = (q: Quote) => setShown((was) => was ?? q);
    const late = setTimeout(() => show(recorded), 15_000);
    readDepth(SIZE).then(
      (r) => show({ loss: r.loss, out: r.split.out, at: r.readAt }),
      () => show(recorded),
    );
    return () => clearTimeout(late);
  }, []);
  const gone = shown && (Number(shown.out) / 1e7) * (shown.loss / (1 - shown.loss));
  return (
    <div className="today" aria-live="polite">
      <h2>Sell 100,000 euros on Stellar today and lose</h2>
      <p className="huge">{shown ? percent(shown.loss) : ' '}</p>
      <p>
        {shown ? (
          <>
            {Math.round(gone!).toLocaleString('en-US')} USDC gone, compared with what a 100 euro sale gets.{' '}
            {shown === recorded ? 'Recorded on' : 'Read from'} mainnet {shown.at.slice(0, 16).replace('T', ' ')} UTC.
          </>
        ) : (
          'Reading mainnet now.'
        )}{' '}
        <Link to="/cost">Read your own size</Link>
      </p>
    </div>
  );
}

const run = DEPLOYMENT?.sizeRun;
const r = run && replay(run);
const recorded = r && { loss: r.mainnetLost, out: r.mainnet, at: run.reference.read_at ?? run.run_at };

export function Home() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  if (!DEPLOYMENT || !r || !recorded) return <p className="wrap bad">{LOAD_ERROR}</p>;
  const { orders } = at(r, STAGES - 1);
  return (
    <>
      <Day aside={<Loss recorded={recorded} />}>
        <h1>
          One price for <br />
          the euro. <br />
          Every noon.
        </h1>
        <p>One auction a day on Stellar, at 12:00 UTC. Everyone who trades gets the same price. What is left without a match is open to bids from trading firms.</p>
        <p className="actions">
          <Link className="btn ink" to="/try">
            Play a whole round
          </Link>
          <Link className="btn" to="/how-it-works">
            How it works
          </Link>
        </p>
      </Day>

      <section className="sunny" aria-labelledby="met-h">
        <div className="wrap met">
          <div>
            <h2 id="met-h">One big sale, three bids, one price</h2>
            <p className="sum">{price(r.price)}</p>
            <p>
              {money(r.sold).replace('.00', '')} test euros traded at that price in a recorded testnet round. Every account was ours and we chose the bids.
            </p>
            <Link className="btn ink" to="/replay">
              Play it step by step
            </Link>
          </div>
          <div className="sheet">
            <Book
              live={{
                market: { reference: r.reference, tick_bps: r.tickBps, phase: CLEAR },
                result: { price: r.price, matched: r.sold, reference: r.reference, tick_bps: r.tickBps },
                orders,
              }}
            />
          </div>
        </div>
      </section>

      <section className="wrap holds" aria-labelledby="holds-h">
        <h2 id="holds-h">Whoever bids, the contract holds this</h2>
        <ul>
          <li>
            <h3>Your limit is your limit</h3>
            <p>Nobody is filled worse than the price they set.</p>
          </li>
          <li>
            <h3>One price for all</h3>
            <p>The first order and the last one trade at the same number.</p>
          </li>
          <li>
            <h3>Sealed until the cutoff</h3>
            <p>Side, size and limit stay hidden until ordering closes. The bond only shows how big the order could be at most.</p>
          </li>
        </ul>
      </section>

      <section className="wrap now" aria-labelledby="now-h">
        <div>
          <h2 id="now-h">The round that is running</h2>
          {live ? <Clock market={live.market} periodSecs={live.config.period_secs} /> : <p className="muted">{error || 'Reading the auction from testnet.'}</p>}
        </div>
        <div>
          {live && live.market.last_trade_round != null && (
            <p>
              Last price: <strong>{price(live.market.last_price)}</strong> in round {String(live.market.last_trade_round)}.
            </p>
          )}
          <p className="actions">
            <Link className="btn sun" to="/rounds">
              See the book
            </Link>
            <Link className="btn" to="/trade">
              Send an order
            </Link>
            <Link className="btn" to="/agent">
              Let an agent sell
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
