import { useEffect, useState } from 'react';
import { CLEAR, SELL, lastCleared } from '../lib/auction.ts';
import { money, price } from '../lib/format.ts';
import { Link } from '../router.tsx';
import { Book } from './Book.tsx';
import { ContractLink, TxLink } from './TxLink.tsx';

type Cleared = NonNullable<Awaited<ReturnType<typeof lastCleared>>>;

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The newest round that traded: one price, the book and every fill. */
export function LastRound({ daily, shortRounds }: { daily: string; shortRounds: string }) {
  const [round, setRound] = useState<Cleared | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    lastCleared([daily, shortRounds]).then(setRound, () => setError('Testnet did not answer. Reload to try again.'));
  }, [daily, shortRounds]);

  return (
    <section className="panel" aria-labelledby="last-h">
      <h2 id="last-h">Latest cleared round</h2>
      {error ? (
        <p className="bad">{error}</p>
      ) : round === undefined ? (
        <p className="muted">Reading the last cleared round from testnet.</p>
      ) : round === null ? (
        <p className="muted">No round traded in the last week. <Link to="/try">Run one now.</Link></p>
      ) : (
        <>
          <p className="loss paid">
            <strong>{price(round.result.price)}</strong> USDC per euro for everyone. {money(round.result.matched)} euros traded in round{' '}
            {String(round.round)} of the{' '}
            <ContractLink id={round.id}>{round.id === daily ? 'daily auction' : 'short-round auction'}</ContractLink>.{' '}
            <TxLink hash={round.tx} />
          </p>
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
    </section>
  );
}
