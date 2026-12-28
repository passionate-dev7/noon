import { Book } from '../components/Book.tsx';
import { Compare } from '../components/Compare.tsx';
import { Clock } from '../components/Clock.tsx';
import { Depth } from '../components/Depth.tsx';
import { LastRound } from '../components/LastRound.tsx';
import { ContractLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';

export function Today() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  const empty = !!live && live.orders.every((o) => o.cancelled);
  return (
    <>
      <div className="intro">
        <h1>Once a day, every euro and dollar order meets at one price.</h1>
        <p>
          Large orders can stay sealed until no new order can answer them. Then market makers compete to fill what is left over, and everyone
          who trades gets the same rate. <a href="#/try">Run a full round yourself in a few minutes.</a>
        </p>
      </div>
      {DEPLOYMENT?.sizeRun && <Compare run={DEPLOYMENT.sizeRun} />}
      {DEPLOYMENT && empty && <LastRound daily={DEPLOYMENT.daily} shortRounds={DEPLOYMENT.short} run={DEPLOYMENT.sizeRun} />}
      <Depth />
      <section className="panel" aria-labelledby="book-h">
        <h2 id="book-h">The daily auction</h2>
        {!DEPLOYMENT ? (
          <p className="bad">{LOAD_ERROR}</p>
        ) : !live ? (
          <p className="muted">{error || 'Reading the auction from testnet.'}</p>
        ) : (
          <>
            {error && <p className="bad">{error}</p>}
            <Clock market={live.market} periodSecs={live.config.period_secs} />
            {empty ? <p className="muted">No orders yet in today's round.</p> : <Book live={live} />}
            <p className="small">
              Last price from a round of 1,000 euros or more:{' '}
              <strong>
                {live.market.last_trade_round == null
                  ? 'none yet'
                  : `${price(live.market.last_price)} in round ${live.market.last_trade_round}`}
              </strong>
              . The testnet euro is TESTEUR, our own test asset. <ContractLink id={DEPLOYMENT.daily}>Contract</ContractLink>
            </p>
          </>
        )}
      </section>
    </>
  );
}
