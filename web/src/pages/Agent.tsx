import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Clock } from '../components/Clock.tsx';
import { Disclosure, Notice, PageHead, Row, Status, StepItem, Steps, Ticket } from '../components/site.tsx';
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
  const log = (lines: typeof run.setup, running: boolean, label: string) =>
    lines.length > 0 && (
      <Disclosure summary={`${label}, ${lines.length} ${lines.length === 1 ? 'step' : 'steps'}`} open={running || lines.some((l) => l.bad)}>
        <Steps
          label={label}
          live
          items={lines.map(
            (l, i): StepItem => ({
              key: i,
              title: l.text,
              aside: l.hash ? <TxLink hash={l.hash} /> : undefined,
              state: l.bad ? 'bad' : running && i === lines.length - 1 ? 'now' : 'done',
            }),
          )}
        />
      </Disclosure>
    );
  const tried = Object.keys(run.tries).length;
  const plan: StepItem[] = [
    { key: 'open', title: 'Open a mandate', note: 'Three throwaway accounts and one mandate.', state: kit ? 'done' : 'now' },
    { key: 'bad', title: 'Make it misbehave', note: 'Four calls the mandate must refuse.', state: !kit ? 'todo' : tried >= MISBEHAVE.length ? 'done' : 'now' },
    { key: 'sell', title: 'Let it sell', note: 'Seal, open, clear and withdraw.', state: kit?.sold ? 'done' : kit ? 'now' : 'todo' },
  ];

  return (
    <>
      <PageHead title="Let an agent sell for you">
        A mandate is an account of yours on Stellar that holds your euros and names one agent key. The agent can sell them for dollars in
        this auction, up to a cap per round, never under your lowest price, with a capped amount at risk as bonds. It never holds the euros or
        the dollars, and the contract refuses everything else.
      </PageHead>
      {!DEPLOYMENT ? (
        <Notice tone="bad" className="mt-10">
          {LOAD_ERROR}
        </Notice>
      ) : (
        <div className="mt-10 grid items-start gap-x-12 gap-y-8 lg:grid-cols-[300px_1fr]">
          <div className="lg:sticky lg:top-24">
            <Steps items={plan} label="Steps" />
          </div>
          <div className="grid min-w-0 gap-8">
            <Ticket id="open-h" title="Open a mandate" flat>
              <p className="mb-5 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">
                Your browser makes three throwaway testnet accounts: an Owner, an Agent and a Maker. The Owner opens a mandate on the{' '}
                <ContractLink id={DEPLOYMENT.short}>short auction</ContractLink> and sends it 150 TESTEUR and 20 USDC. The Agent holds neither.
              </p>
              <div className={run.setup.length ? 'mb-5' : ''}>
                <Button size="lg" className="max-sm:w-full" disabled={run.opening || run.selling} onClick={() => void open(DEPLOYMENT!.short)}>
                  {run.opening ? 'Opening' : kit ? 'Open another mandate' : 'Open a mandate'}
                </Button>
              </div>
              {log(run.setup, run.opening, 'Opening the mandate')}
            </Ticket>

            <Ticket id="bad-h" title="Make it misbehave" flat>
              <p className="mb-5 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">
                Each button signs the real call with the Agent's key and asks the network what it would do. The answer is the mandate's own.
              </p>
              {!kit && <p className="mb-3 text-[15px] font-medium">Open a mandate first. These calls are signed with its Agent key.</p>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {MISBEHAVE.map(([key, label]) => (
                  <Button key={key} variant="outline" size="lg" className="h-auto min-h-11 px-4 py-2 whitespace-normal" disabled={!kit || run.trying.has(key)} onClick={() => void misbehave(key)}>
                    {label}
                  </Button>
                ))}
              </div>
              <ul className="mt-5 grid gap-3 empty:hidden" aria-live="polite">
                {MISBEHAVE.filter(([key]) => run.tries[key]).map(([key]) => (
                  <li key={key}>
                    <Notice tone={run.tries[key].bad ? 'bad' : 'info'}>{run.tries[key].text}</Notice>
                  </li>
                ))}
              </ul>
            </Ticket>

            <Ticket id="sell-h" title="Let it sell" flat>
              <p className="mb-5 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">
                The Agent waits for an order phase, seals 100 euros at the owner's lowest price and opens the sale in the reveal window. The Maker
                buys, the round clears, and the Owner withdraws the dollars. It takes about three minutes; keep this tab open.
              </p>
              {live && (
                <div className="mb-5">
                  <Clock market={live.market} periodSecs={live.config.period_secs} />
                </div>
              )}
              {!live && error && <p className="mb-5 text-[15px] text-muted-foreground">{error}</p>}
              <div className={run.sale.length ? 'mb-5' : ''}>
                {!kit && <p className="mb-3 text-[15px] font-medium">Open a mandate first.</p>}
                <Button size="lg" className="max-sm:w-full" disabled={!kit || kit.sold || run.selling || run.opening} onClick={() => void sell(DEPLOYMENT!.short)}>
                  {run.selling ? 'Selling' : kit?.sold ? 'Sold' : 'Let it sell'}
                </Button>
              </div>
              {log(run.sale, run.selling, 'The sale')}
            </Ticket>

            <Ticket
              id="state-h"
              title="The mandate"
              flat
              aside={<Status tone={shown ? 'good' : readError ? 'bad' : 'idle'}>{shown ? 'Read from testnet' : readError ? 'No answer' : 'Waiting'}</Status>}
            >
              {!shown ? (
                <p className="text-[15px] text-muted-foreground">{readError || (target ? 'Reading the mandate from testnet.' : 'Open a mandate to see it here.')}</p>
              ) : (
                <>
                  <p className="mb-5 text-[15px] text-muted-foreground">
                    {kit ? 'Your mandate, read from testnet every few seconds.' : 'The mandate from a recorded sale, read from testnet. Open your own to try it.'}
                  </p>
                  <dl className="grid gap-3">
                    <Row label="Sells">euros for dollars, only in this auction</Row>
                    <Row label="Cap per round">{money(shown.mandate.terms.sell_cap)} euros</Row>
                    <Row label="Lowest price">{price(shown.mandate.terms.min_price)} USDC per euro</Row>
                    <Row label="Bond cap per round">{money(shown.mandate.terms.bond_cap)} USDC</Row>
                    <Row label="Used this round">
                      {money(shown.used.sold)} of {money(shown.mandate.terms.sell_cap)} euros offered, {money(shown.used.bonded)} of{' '}
                      {money(shown.mandate.terms.bond_cap)} USDC bonded
                    </Row>
                    <Row label="Holds">
                      {money(shown.euros)} euros and {money(shown.dollars)} USDC
                    </Row>
                    <Row label="Agent">
                      <span className="font-mono text-[13px]">{short(shown.mandate.agent)}</span>
                    </Row>
                    <Row label="Contract">
                      <ContractLink id={target!}>{short(target!)}</ContractLink>
                    </Row>
                  </dl>
                </>
              )}
            </Ticket>

            {!kit && MANDATE_RUN && (
              <Ticket id="rec-h" title="A recorded sale" flat>
                <p className="mb-6 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">
                  An agent sold {money(BigInt(MANDATE_RUN.sold))} euros for {money(BigInt(MANDATE_RUN.received))} USDC from the mandate above.
                  Steps with a link are on the ledger, including an order the mandate refused. The other refusals are the network's answer to a signed call.
                </p>
                <Steps
                  label="Recorded sale"
                  items={MANDATE_RUN.steps.map(
                    (s): StepItem => ({
                      key: s.step,
                      title: `${sentence(shorten(s.step))}.`,
                      note: (
                        <>
                          {s.refused && <>Refused by the mandate. {REFUSALS[errorCode(s.refused)][1]}</>}
                          {s.failed_tx && <>Failed on the ledger, as it must.</>}
                        </>
                      ),
                      aside: (
                        <span className="flex flex-wrap gap-x-4">
                          {s.failed_tx && <TxLink hash={s.failed_tx} />}
                          {s.hash && <TxLink hash={s.hash} />}
                        </span>
                      ),
                      state: 'done',
                    }),
                  )}
                />
              </Ticket>
            )}

            <Notice tone="warn">
              If the agent's key is stolen, the thief can sell up to the cap at the lowest price in each round and lose the bonds. Caps of 0 stop
              new orders. The Maker in this run is ours.
            </Notice>
          </div>
        </div>
      )}
    </>
  );
}
