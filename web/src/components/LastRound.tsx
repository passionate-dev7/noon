import { useEffect, useState } from 'react';
import type { SizeRun } from '../config.ts';
import { CLEAR, SELL, lastCleared, recordedRound } from '../lib/auction.ts';
import { UNIT } from '../lib/depth.ts';
import { money, price } from '../lib/format.ts';
import { Book } from './Book.tsx';
import { ContractLink, TxLink } from './TxLink.tsx';

type Cleared = NonNullable<Awaited<ReturnType<typeof lastCleared>>>;

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The recorded large round, or else the newest round that traded: one price, the book and every fill. */
export function LastRound({ daily, shortRounds, run }: { daily: string; shortRounds: string; run?: SizeRun }) {
  const [round, setRound] = useState<Cleared | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    (run ? recordedRound(run) : lastCleared([daily, shortRounds])).then(setRound, () => setError('Testnet did not answer. Reload to try again.'));
  }, [daily, shortRounds, run]);

  return (
    <section className="panel" aria-labelledby="last-h">
      <h2 id="last-h">{run ? `Every order in the ${(BigInt(run.sold) / UNIT).toLocaleString('en-US')} euro round` : 'Latest cleared round'}</h2>
      {error ? (
        <p className="bad">{error}</p>
      ) : round === undefined ? (
        <p className="muted">Reading the last cleared round from testnet.</p>
      ) : round === null ? (
        <p className="muted">No round traded in the last week. <a href="#/try">Run one now.</a></p>
      ) : (
        <>
          <p className="loss">
            <strong>{price(round.result.price)}</strong> USDC per euro for everyone. {money(round.result.matched)} euros traded in round{' '}
            {String(round.round)} of {run ? 'its own ' : 'the '}
            <ContractLink id={round.id}>{run ? 'auction' : round.id === daily ? 'daily auction' : 'short-round auction'}</ContractLink>.{' '}
            <TxLink hash={round.tx} />
          </p>
          {round.orders.length === 0 && run ? (
            <ul className="rows">
              {run.fills.map((f) => (
                <li key={f.claim_tx}>
                  <span className="hash">{short(f.address)}</span>
                  <span>
                    filled {money(BigInt(f.filled))}, received {money(BigInt(f.testeur))} TESTEUR and {money(BigInt(f.usdc))} USDC{' '}
                    <TxLink hash={f.claim_tx} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <>
            <Book live={{ market: { reference: round.result.reference, tick_bps: round.result.tick_bps, phase: CLEAR }, result: round.result, orders: round.orders }} />
            <ul className="rows">
              {round.orders.map((o) => (
                <li key={`${o.owner}:${o.id}`}>
                  <span>
                    <span className="hash">{short(o.owner)}</span> {o.side === SELL ? 'sell' : 'buy'} {money(o.amount)} euros, limit {price(o.limit)}{' '}
                    <TxLink hash={o.tx} />
                  </span>
                  {o.fill ? (
                    <span>
                      filled {money(o.fill.filled)}, received {money(o.fill.base)} TESTEUR and {money(o.fill.quote)} USDC <TxLink hash={o.fill.tx} />
                    </span>
                  ) : (
                    <span className="muted">not claimed yet</span>
                  )}
                </li>
              ))}
            </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
