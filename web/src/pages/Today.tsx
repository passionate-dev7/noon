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
        <h1>One euro price a day, set at noon UTC.</h1>
        <p>
          Buy or sell euros for dollars on Stellar. A large order can stay hidden until ordering closes. Then it is public, market makers
          compete to fill what is left, and everyone who trades gets the same price.{' '}
          <a href="#/try">Run a full round yourself in about five minutes.</a>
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
              . Round 0 is played by our own accounts. The testnet euro is TESTEUR, our own test asset. <ContractLink id={DEPLOYMENT.daily}>Contract</ContractLink>
            </p>
          </>
        )}
      </section>
    </>
  );
}
