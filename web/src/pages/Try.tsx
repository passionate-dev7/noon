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
      <div className="intro">
        <h1>Play a whole round.</h1>
        <p>Your browser plays five people on testnet. No wallet and no sign-up. It takes four to ten minutes, so keep this tab open.</p>
        <p>
          Short on time? <Link to="/replay">Watch a finished round</Link> instead.
        </p>
      </div>
      {!DEPLOYMENT ? (
        <p className="bad">{LOAD_ERROR}</p>
      ) : (
        <>
          {run.outcome && (
            <section className="outcome" aria-labelledby="out-h">
              <h2 id="out-h">
                {money(run.outcome.sold).replace('.00', '')} euros sold for {money(run.outcome.got)} USDC
              </h2>
              <p>
                Everyone who traded in this round got {price(run.outcome.price)}. The order that was never opened lost its bond of {money(run.outcome.bondLost)} USDC.{' '}
                <TxLink hash={run.outcome.hash} />
              </p>
            </section>
          )}
          <section className="panel" aria-labelledby="run-h">
            <h2 id="run-h">The round</h2>
            <p className="muted">
              This runs on a <ContractLink id={DEPLOYMENT.short}>copy of the auction with short rounds</ContractLink>. The euro is TESTEUR, our
              own test asset; the dollar is Circle's testnet USDC. A bond is 1% of the sealed size. After quiet rounds the allowed price range and the bond get bigger, so
              your browser first trades 1,000 euros between two orders of its own to bring them back. That adds up to four minutes.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={run.busy}
              onClick={() => {
                void start(DEPLOYMENT!.short).then(refresh);
                refresh();
              }}
            >
              {run.busy ? 'Round running' : run.lines.length ? 'Run another round' : 'Run a round'}
            </button>
            {run.lines.length === 0 && (
              <dl className="cast">
                {CAST.map(([who, does]) => (
                  <div key={who}>
                    <dt>{who}</dt>
                    <dd>{does}</dd>
                  </div>
                ))}
              </dl>
            )}
            <ol className="log" aria-live="polite">
              {run.lines.map((l, i) => (
                <li key={i} className={l.bad ? 'bad' : undefined}>
                  {l.text} {l.hash && <TxLink hash={l.hash} />}
                </li>
              ))}
            </ol>
          </section>
          <section className="panel" aria-labelledby="live-h">
            <h2 id="live-h">The book, live</h2>
            {!live ? (
              <p className="muted">{error || 'Reading the auction from testnet.'}</p>
            ) : (
              <>
                <Clock market={live.market} periodSecs={live.config.period_secs} />
                <Book live={live} />
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
