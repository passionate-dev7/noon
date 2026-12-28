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

/** The recorded loss first, then the one mainnet quotes now. */
function Loss({ recorded, out, at: when }: { recorded: number; out: bigint; at: string }) {
  const [now, setNow] = useState<{ loss: number; out: bigint; at: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    readDepth(SIZE).then(
      (r) => setNow({ loss: r.loss, out: r.split.out, at: r.readAt }),
      () => setFailed(true),
    );
  }, []);
  const shown = now ?? { loss: recorded, out, at: when };
  const gone = (Number(shown.out) / 1e7) * (shown.loss / (1 - shown.loss));
  return (
    <section className="wrap loss-big" aria-labelledby="loss-h">
      <h2 id="loss-h">Sell 100,000 euros on Stellar today and lose</h2>
      <p className="huge">{percent(shown.loss)}</p>
      <div>
        <p>
          That is {Math.round(gone).toLocaleString('en-US')} USDC gone, even when the sale is split the best way across mainnet venues.
        </p>
        <p className="muted" aria-live="polite">
          {now ? 'Read from mainnet' : failed ? 'Recorded on mainnet' : 'Reading mainnet now. Recorded'} {shown.at.slice(0, 16).replace('T', ' ')} UTC, against the rate for 100 EURC.
        </p>
        <Link className="btn" to="/cost">
          Read your own size
        </Link>
      </div>
    </section>
  );
}

export function Home() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  const run = DEPLOYMENT?.sizeRun;
  if (!DEPLOYMENT || !run) return <p className="wrap bad">{LOAD_ERROR}</p>;
  const r = replay(run);
  const { orders } = at(r, STAGES - 1);
  return (
    <>
      <Day>
        <h1>
          One price for <br />
          the euro. <br />
          Every noon.
        </h1>
        <p>One auction a day on Stellar. Everyone who trades gets the same price, and makers compete for what is left over.</p>
        <p className="actions">
          <Link className="btn ink" to="/try">
            Play a whole round
          </Link>
          <Link className="btn" to="/how-it-works">
            How it works
          </Link>
        </p>
      </Day>

      <Loss recorded={r.mainnetLost} out={r.mainnet} at={run.reference.read_at ?? run.run_at} />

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
            <p>Side, size and limit stay hidden until ordering closes. The bond shows only a ceiling on the size.</p>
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
