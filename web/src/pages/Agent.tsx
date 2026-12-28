import { useEffect, useState } from 'react';
import { Clock } from '../components/Clock.tsx';
import { ContractLink, TxLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR, MANDATE_RUN } from '../config.ts';
import { misbehave, open, readMandate, run, sell } from '../lib/agent.ts';
import { errorCode } from '../lib/errors.ts';
import { money, price } from '../lib/format.ts';
import { useLive } from '../lib/live.ts';
import { REFUSALS } from '../lib/mandate.ts';

const MISBEHAVE = [
  ['cap', 'Sell 100.01 euros'],
  ['floor', "Sell under the owner's lowest price"],
  ['buy', 'Buy euros'],
  ['self', 'Send itself 1 euro'],
] as const;

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-6)}`;
// a 56 character contract id would run past a phone screen
const shorten = (s: string) => s.replace(/C[A-Z2-7]{55}/g, (id) => `${id.slice(0, 8)}...`);
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Agent() {
  const [, setVersion] = useState(0);
  run.redraw = () => setVersion((v) => v + 1);
  const { live, error } = useLive(DEPLOYMENT?.short);
  const target = run.kit?.setup.mandate ?? MANDATE_RUN?.mandate;
  const [state, setState] = useState<(Awaited<ReturnType<typeof readMandate>> & { id: string }) | null>(null);
  const [readError, setReadError] = useState('');
  const progress = run.setup.length + run.sale.length + Object.keys(run.tries).length;
  useEffect(() => {
    if (!target) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const read = await readMandate(target);
        if (stop) return;
        setState({ ...read, id: target });
        setReadError('');
      } catch {
        if (!stop) setReadError('Testnet did not answer. Trying again.');
      }
      if (!stop) timer = setTimeout(load, 6000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [target, progress]);
  const shown = state?.id === target ? state : null;
  const kit = run.kit;
  const log = (lines: typeof run.setup) => (
    <ol className="log" aria-live="polite">
      {lines.map((l, i) => (
        <li key={i} className={l.bad ? 'bad' : undefined}>
          {l.text} {l.hash && <TxLink hash={l.hash} />}
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <div className="intro">
        <h1>Let an agent sell for you.</h1>
        <p>
          A mandate is an account of yours on Stellar that holds your euros and names one agent key. The agent can sell them for dollars in
          this auction, up to a cap per round, never under your lowest price, with a capped amount at risk as bonds. It never holds the euros or
          the dollars, and the contract refuses everything else.
        </p>
      </div>
      {!DEPLOYMENT ? (
        <p className="bad">{LOAD_ERROR}</p>
      ) : (
        <>
          <section className="panel" aria-labelledby="open-h">
            <h2 id="open-h">Open a mandate</h2>
            <p className="muted">
              Your browser makes three throwaway testnet accounts: an Owner, an Agent and a Maker. The Owner opens a mandate on the{' '}
              <ContractLink id={DEPLOYMENT.short}>short auction</ContractLink> and sends it 150 TESTEUR and 20 USDC. The Agent holds neither.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={run.opening || run.selling}
              onClick={() => void open(DEPLOYMENT!.short)}
            >
              {run.opening ? 'Opening' : kit ? 'Open another mandate' : 'Open a mandate'}
            </button>
            {log(run.setup)}
          </section>

          <section className="panel" aria-labelledby="state-h">
            <h2 id="state-h">The mandate</h2>
            {!shown ? (
              <p className="muted">{readError || (target ? 'Reading the mandate from testnet.' : 'Open a mandate to see it here.')}</p>
            ) : (
              <>
                <p className="muted">
                  {kit ? 'Your mandate, read from testnet every few seconds.' : 'The mandate from a recorded sale, read from testnet. Open your own to try it.'}
                </p>
                <dl className="facts">
                  <dt>Sells</dt>
                  <dd>euros for dollars, only in this auction</dd>
                  <dt>Cap per round</dt>
                  <dd>{money(shown.mandate.terms.sell_cap)} euros</dd>
                  <dt>Lowest price</dt>
                  <dd>{price(shown.mandate.terms.min_price)} USDC per euro</dd>
                  <dt>Bond cap per round</dt>
                  <dd>{money(shown.mandate.terms.bond_cap)} USDC</dd>
                  <dt>Used this round</dt>
                  <dd>
                    {money(shown.used.sold)} of {money(shown.mandate.terms.sell_cap)} euros offered, {money(shown.used.bonded)} of{' '}
                    {money(shown.mandate.terms.bond_cap)} USDC bonded
                  </dd>
                  <dt>Holds</dt>
                  <dd>
                    {money(shown.euros)} euros and {money(shown.dollars)} USDC
                  </dd>
                  <dt>Agent</dt>
                  <dd>{short(shown.mandate.agent)}</dd>
                  <dt>Contract</dt>
                  <dd>
                    <ContractLink id={target!}>{short(target!)}</ContractLink>
                  </dd>
                </dl>
              </>
            )}
          </section>

          {!kit && MANDATE_RUN && (
            <section className="panel" aria-labelledby="rec-h">
              <h2 id="rec-h">A recorded sale</h2>
              <p className="muted">
                An agent sold {money(BigInt(MANDATE_RUN.sold))} euros for {money(BigInt(MANDATE_RUN.received))} USDC from the mandate above.
                Steps with a link are on the ledger, including an order the mandate refused. The other refusals are the network's answer to a signed call.
              </p>
              <ol className="log">
                {MANDATE_RUN.steps.map((s) => (
                  <li key={s.step}>
                    {sentence(shorten(s.step))}.{' '}
                    {s.refused && <>Refused by the mandate. {REFUSALS[errorCode(s.refused)][1]}</>}
                    {s.failed_tx && (
                      <>
                        Failed on the ledger, as it must. <TxLink hash={s.failed_tx} />
                      </>
                    )}
                    {s.hash && <TxLink hash={s.hash} />}
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="panel" aria-labelledby="bad-h">
            <h2 id="bad-h">Make it misbehave</h2>
            <p className="muted">
              Each button signs the real call with the Agent's key and asks the network what it would do. The answer is the mandate's own.
            </p>
            <div className="actions">
              {MISBEHAVE.map(([key, label]) => (
                <button key={key} type="button" className="btn" disabled={!kit || run.trying.has(key)} onClick={() => void misbehave(key)}>
                  {label}
                </button>
              ))}
            </div>
            <ul className="log">
              {MISBEHAVE.filter(([key]) => run.tries[key]).map(([key]) => (
                <li key={key} className={run.tries[key].bad ? 'bad' : undefined}>
                  {run.tries[key].text}
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-labelledby="sell-h">
            <h2 id="sell-h">Let it sell</h2>
            <p className="muted">
              The Agent waits for an order phase, seals 100 euros at the owner's lowest price and opens the sale in the reveal window. The Maker
              buys, the round clears, and the Owner withdraws the dollars. It takes about three minutes; keep this tab open.
            </p>
            {live && <Clock market={live.market} periodSecs={live.config.period_secs} />}
            {!live && error && <p className="muted">{error}</p>}
            <button type="button" className="btn primary" disabled={!kit || kit.sold || run.selling || run.opening} onClick={() => void sell(DEPLOYMENT!.short)}>
              {run.selling ? 'Selling' : kit?.sold ? 'Sold' : 'Let it sell'}
            </button>
            {log(run.sale)}
          </section>
          <p className="small muted">
            If the agent's key is stolen, the thief can sell up to the cap at the lowest price in each round and lose the bonds. Caps of 0 stop
            new orders. The Maker in this run is ours.
          </p>
        </>
      )}
    </>
  );
}
