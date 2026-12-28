import { Book } from '../components/Book.tsx';
import { Clock } from '../components/Clock.tsx';
import { LastRound } from '../components/LastRound.tsx';
import { ContractLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';

export function Rounds() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  if (!DEPLOYMENT) return <p className="bad">{LOAD_ERROR}</p>;
  const empty = !!live && live.orders.every((o) => o.cancelled);
  return (
    <>
      <div className="title">
        <h1>Today’s round</h1>
        <p>
          Read from <ContractLink id={DEPLOYMENT.daily}>the daily auction</ContractLink> on Stellar testnet. The euro is TESTEUR, our own test
          asset. Round 0 is played by our own accounts.
        </p>
      </div>
      <section className="panel" aria-labelledby="book-h">
        <h2 id="book-h" className="sr">
          The book
        </h2>
        {!live ? (
          <p className="muted">{error || 'Reading the auction from testnet.'}</p>
        ) : (
          <>
            {error && <p className="bad">{error}</p>}
            <Clock market={live.market} periodSecs={live.config.period_secs} />
            {empty && !live.sealed.length ? <p className="muted">No orders yet in this round.</p> : <Book live={live} />}
            <p>
              Last price from a round of 1,000 euros or more:{' '}
              <strong>
                {live.market.last_trade_round == null ? 'none yet' : `${price(live.market.last_price)} in round ${live.market.last_trade_round}`}
              </strong>
              .
            </p>
          </>
        )}
      </section>
      <LastRound daily={DEPLOYMENT.daily} shortRounds={DEPLOYMENT.short} />
    </>
  );
}
