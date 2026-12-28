import { useState } from 'react';
import { Book } from '../components/Book.tsx';
import { Clock } from '../components/Clock.tsx';
import { ContractLink, TxLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import { UserError, explain } from '../lib/errors.ts';
import { useLive } from '../lib/live.ts';
import { money, price } from '../lib/format.ts';
import { playRound, type Line, type Outcome } from '../lib/round.ts';
import { Link } from '../router.tsx';
import { Button } from '@/components/ui/button';
import { Notice, PageHead, Status, StepItem, Steps, Ticket } from '../components/site.tsx';

// kept outside the component so a round keeps running if the visitor changes page
const run = { lines: [] as (Line & { bad?: boolean })[], busy: false, outcome: null as Outcome | null, redraw: () => {} };

async function start(id: string) {
  run.busy = true;
  run.lines = [];
  run.outcome = null;
  const log = (line: Line & { bad?: boolean }) => {
    run.lines = [...run.lines, line];
    run.redraw();
  };
  try {
    run.outcome = await playRound(id, log);
  } catch (err) {
    log({ text: err instanceof UserError ? err.message : explain(err), hash: (err as UserError).hash, bad: true });
  }
  run.busy = false;
  run.redraw();
}

const CAST = [
  ['The treasurer', 'Seals a sale of 1,000 euros and opens it after the cutoff.'],
  ['The importer', 'Buys 300 euros in the open.'],
  ['The walker', 'Seals an order, never opens it and loses the bond.'],
  ['Two makers', 'Compete to buy the rest.'],
];

export function Try() {
  const [, setVersion] = useState(0);
  run.redraw = () => setVersion((v) => v + 1);
  const { live, error, refresh } = useLive(DEPLOYMENT?.short);

  return (
    <>
      <PageHead title="Play a whole round.">
        <p>Your browser plays five people on testnet. No wallet and no sign-up. It takes four to ten minutes, so keep this tab open.</p>
        <p className="mt-2">
          Short on time?{' '}
          <Link to="/replay" className="text-foreground underline decoration-border underline-offset-4">
            Watch a finished round
          </Link>{' '}
          instead.
        </p>
      </PageHead>
      {!DEPLOYMENT ? (
        <Notice tone="bad" className="mt-10">
          {LOAD_ERROR}
        </Notice>
      ) : (
        <div className="mt-10 grid gap-8">
          <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[340px_1fr]">
            <div className="max-lg:order-2 lg:sticky lg:top-24">
              {run.lines.length === 0 ? (
                <>
                  <p className="mb-5 text-[15px] font-medium">Who plays</p>
                  <dl className="grid gap-5">
                    {CAST.map(([who, does]) => (
                      <div key={who} className="border-l-2 pl-4">
                        <dt className="text-[15px] font-medium">{who}</dt>
                        <dd className="text-[15px] leading-6 text-muted-foreground">{does}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              ) : (
                <>
                  <p className="mb-5 text-[15px] font-medium">The round so far</p>
                  <Steps
                    label="Round progress"
                    live
                    items={run.lines.map(
                      (l, i): StepItem => ({
                        key: i,
                        title: l.text,
                        aside: l.hash ? <TxLink hash={l.hash} /> : undefined,
                        state: l.bad ? 'bad' : run.busy && i === run.lines.length - 1 ? 'now' : 'done',
                      }),
                    )}
                  />
                </>
              )}
            </div>
            <div className="grid min-w-0 gap-8">
              {run.outcome && (
                <Ticket
                  id="out-h"
                  title={`${money(run.outcome.sold).replace('.00', '')} euros sold for ${money(run.outcome.got)} USDC`}
                  flat
                  aside={<Status tone="good">Cleared</Status>}
                >
                  <p className="max-w-[68ch] text-[17px] leading-7">
                    Everyone who traded in this round got {price(run.outcome.price)}. The order that was never opened lost its bond of {money(run.outcome.bondLost)} USDC.{' '}
                    <TxLink hash={run.outcome.hash} />
                  </p>
                </Ticket>
              )}
              <Ticket id="run-h" title="The round" flat>
                <p className="mb-6 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">
                  This runs on a <ContractLink id={DEPLOYMENT.short}>copy of the auction with short rounds</ContractLink>. The euro is TESTEUR, our
                  own test asset; the dollar is Circle's testnet USDC. A bond is 1% of the sealed size. After quiet rounds the allowed price range and the bond get bigger, so
                  your browser first trades 1,000 euros between two orders of its own to bring them back. That adds up to four minutes.
                </p>
                <Button
                  size="lg"
                  className="max-sm:w-full"
                  disabled={run.busy}
                  onClick={() => {
                    void start(DEPLOYMENT!.short).then(refresh);
                    refresh();
                  }}
                >
                  {run.busy ? 'Round running' : run.lines.length ? 'Run another round' : 'Run a round'}
                </Button>
              </Ticket>
            </div>
          </div>

          <Ticket id="live-h" title="The book, live" flat aside={<Status tone={live ? 'good' : error ? 'bad' : 'idle'}>{live ? 'Testnet, live' : error ? 'No answer' : 'Reading testnet'}</Status>}>
            {!live ? (
              <p className="text-[15px] text-muted-foreground">{error || 'Reading the auction from testnet.'}</p>
            ) : (
              <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[1fr_560px]">
                <Clock market={live.market} periodSecs={live.config.period_secs} />
                <div className="min-w-0">
                  <Book live={live} />
                </div>
              </div>
            )}
          </Ticket>
        </div>
      )}
    </>
  );
}
