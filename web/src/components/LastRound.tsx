import { useEffect, useState } from 'react';
import { TableBody } from '@/components/ui/table';
import { CLEAR, SELL, lastCleared } from '../lib/auction.ts';
import { money, price } from '../lib/format.ts';
import { Link } from '../router.tsx';
import { Book } from './Book.tsx';
import { Notice, Records, RecordHead, Status, Td, Th, Ticket, Tr } from './site.tsx';
import { TokenMark } from './Token.tsx';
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
    <Ticket
      id="last-h"
      title="Latest cleared round"
      flat
      aside={<Status tone={error ? 'bad' : round ? 'good' : 'idle'}>{error ? 'No answer' : round ? 'Cleared' : round === null ? 'None this week' : 'Reading testnet'}</Status>}
    >
      {error ? (
        <Notice tone="bad">{error}</Notice>
      ) : round === undefined ? (
        <p className="text-[15px] text-muted-foreground">Reading the last cleared round from testnet.</p>
      ) : round === null ? (
        <p className="text-[15px] text-muted-foreground">
          No round traded in the last week. <Link to="/try" className="text-foreground underline decoration-border underline-offset-4">Run one now.</Link>
        </p>
      ) : (
        <>
          <p className="max-w-[72ch] text-[17px] leading-7">
            <strong className="font-semibold tabular-nums">{price(round.result.price)}</strong> USDC per euro for everyone. {money(round.result.matched)} euros traded in round{' '}
            {String(round.round)} of the <ContractLink id={round.id}>{round.id === daily ? 'daily auction' : 'short-round auction'}</ContractLink>. <TxLink hash={round.tx} />
          </p>
          <div className="mt-6 grid items-start gap-x-10 gap-y-8 xl:grid-cols-[500px_1fr]">
            <div className="min-w-0">
              <Book live={{ market: { reference: round.result.reference, tick_bps: round.result.tick_bps, phase: CLEAR }, result: round.result, orders: round.orders }} />
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl border">
              <Records>
                <RecordHead>
                  <Tr className="hover:bg-transparent md:h-11">
                    <Th>Account</Th>
                    <Th>Order</Th>
                    <Th>Result</Th>
                  </Tr>
                </RecordHead>
                <TableBody>
                  {round.orders.map((o) => (
                    <Tr key={`${o.owner}:${o.id}`}>
                      <Td label="Account">
                        <span className="block font-mono text-[13px]">{short(o.owner)}</span>
                        <TxLink hash={o.tx} />
                      </Td>
                      <Td label="Order">
                        <span className="flex items-center gap-2">
                          <TokenMark code="TESTEUR" className="size-6" />
                          <span>
                            {o.side === SELL ? 'sell' : 'buy'} {money(o.amount)} euros
                            <span className="block text-sm text-muted-foreground">limit {price(o.limit)}</span>
                          </span>
                        </span>
                      </Td>
                      <Td label="Result" className="max-md:col-span-2 md:whitespace-normal">
                        {o.fill ? (
                          <>
                            <Status tone="good">Claimed</Status>
                            <span className="block text-sm text-muted-foreground">
                              filled {money(o.fill.filled)}, received {money(o.fill.base)} TESTEUR and {money(o.fill.quote)} USDC <TxLink hash={o.fill.tx} />
                            </span>
                          </>
                        ) : (
                          <Status tone="idle">not claimed yet</Status>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TableBody>
              </Records>
            </div>
          </div>
        </>
      )}
    </Ticket>
  );
}
