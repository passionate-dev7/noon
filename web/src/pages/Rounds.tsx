import { Book } from '../components/Book.tsx';
import { Clock } from '../components/Clock.tsx';
import { LastRound } from '../components/LastRound.tsx';
import { Notice, PageHead, Row, Status, Ticket } from '../components/site.tsx';
import { ContractLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { roundDay } from '../lib/day.ts';
import { price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';

export function Rounds() {
  const { live, error } = useLive(DEPLOYMENT?.daily);
  if (!DEPLOYMENT) return <Notice tone="bad" className="mt-12">{LOAD_ERROR}</Notice>;
  const empty = !!live && live.orders.every((o) => o.cancelled);
  return (
    <>
      <PageHead title="Rounds, live from testnet">
        Read from <ContractLink id={DEPLOYMENT.daily}>the daily auction</ContractLink> on Stellar testnet. The euro is TESTEUR, our own test asset. We play both sides of it with our own accounts.
      </PageHead>
      <div className="mt-10 grid gap-8">
        <Ticket id="book-h" title="Today’s round" aside={<Status tone={live ? 'good' : 'idle'}>{live ? 'Testnet, live' : 'Reading testnet'}</Status>} flat>
          {!live ? (
            <p className="text-[15px] text-muted-foreground">{error || 'Reading the auction from testnet.'}</p>
          ) : (
            <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[1fr_560px]">
              <div className="grid gap-6">
                {error && <Notice tone="bad">{error}</Notice>}
                <Clock market={live.market} periodSecs={live.config.period_secs} />
                <dl className="border-t pt-5">
                  <Row label="Last price from a round of 1,000 euros or more">
                    <strong className="font-semibold">{live.market.last_trade_round == null ? 'none yet' : `${price(live.market.last_price)}, set on ${roundDay(live.config, live.market.last_trade_round)}`}</strong>
                  </Row>
                </dl>
              </div>
              <div className="min-w-0">{empty && !live.sealed.length ? <p className="text-[15px] text-muted-foreground">No orders yet in this round.</p> : <Book live={live} />}</div>
            </div>
          )}
        </Ticket>
        <LastRound daily={DEPLOYMENT.daily} shortRounds={DEPLOYMENT.short} />
      </div>
    </>
  );
}
