import { IMBALANCE, ORDER, REVEAL, priceAt } from '../lib/auction.ts';
import { levels, meet, type Level } from '../lib/book.ts';
import { money, price } from '../lib/format.ts';
import type { Live } from '../lib/live.ts';

type Shown = Pick<Live, 'result'> & {
  orders: Parameters<typeof levels>[0];
  sealed?: Pick<NonNullable<Live['sealed']>[number], 'bond'>[];
  market: Pick<Live['market'], 'reference' | 'tick_bps' | 'phase'>;
  imbalance?: Live['imbalance'];
};

export function Book({ live }: { live: Shown }) {
  const { market, imbalance, result } = live;
  const rows = levels(live.orders);
  const max = rows.reduce((m, l) => (l.offered > m ? l.offered : l.wanted > m ? l.wanted : m), 1n);
  // worked out here because the contract's imbalance view stays as it was when orders closed
  const now = meet(rows);
  const final = result && result.matched > 0n ? result : null;
  const meetAt = final ? final.price : now.matched > 0n ? priceAt(market, now.tick - 50) : market.reference;
  const matched = final ? final.matched : now.matched;
  const at = (l: Level) => priceAt(market, l.tick - 50);
  const above = rows.filter((l) => at(l) > meetAt);
  const below = rows.filter((l) => at(l) <= meetAt);
  const closed = live.sealed?.length ?? 0;
  const bonds = (live.sealed ?? []).reduce((n, s) => n + s.bond, 0n);

  // a bar grows from the middle column outwards, behind the size
  const side = (v: bigint, kind: 'euro' | 'dollar') =>
    v > 0n && (
      <>
        <span
          aria-hidden="true"
          className={`absolute inset-y-[3px] ${kind === 'euro' ? 'right-0 rounded-l-sm bg-bad-soft' : 'left-0 rounded-r-sm bg-good-soft'}`}
          style={{ width: `${Math.max(2, Number((v * 100n) / max))}%` }}
        />
        <span className="relative px-3">{money(v)}</span>
      </>
    );
  const row = (l: Level) => (
    <tr key={l.tick} className="h-8">
      <td className="relative w-[34%] text-right">{side(l.offered, 'euro')}</td>
      <th scope="row" className="w-[32%] px-3 text-center font-normal">
        {price(at(l))}
      </th>
      <td className="relative w-[34%] text-left">{side(l.wanted, 'dollar')}</td>
    </tr>
  );

  return (
    <>
      <table className="w-full table-fixed text-[15px] tabular-nums">
        <caption className="sr-only">Orders in this round by limit price, in euros</caption>
        <thead>
          <tr className="h-10 border-b text-[13px] font-normal text-muted-foreground">
            <th scope="col" className="px-2 text-right font-normal sm:px-3">
              <span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-[2px] bg-bad align-baseline" />
              Euro orders
            </th>
            <th scope="col" className="px-2 text-center font-normal sm:px-3">
              Limit
            </th>
            <th scope="col" className="px-2 text-left font-normal sm:px-3">
              <span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-[2px] bg-good align-baseline" />
              Dollar orders
            </th>
          </tr>
        </thead>
        <tbody>
          {above.map(row)}
          <tr className="h-11 border-y bg-muted/70">
            <th colSpan={3} scope="row" className="px-3 text-center font-normal">
              <span aria-hidden="true" className="mr-2 inline-block size-2 rounded-full bg-brand align-middle" />
              <strong className="font-semibold">{price(meetAt)}</strong>{' '}
              <span className="text-muted-foreground">
                {matched === 0n ? 'reference price, nothing matches yet' : `${final ? 'clearing price' : 'price if it closed now'}, ${money(matched)} euros trade`}
              </span>
            </th>
          </tr>
          {below.map(row)}
        </tbody>
      </table>
      {closed > 0 && (market.phase === ORDER || market.phase === REVEAL) && (
        <p className="mt-3 text-sm text-muted-foreground">
          {closed === 1 ? '1 sealed order is waiting. Its' : `${closed} sealed orders are waiting. Their`} side, size and limit are hidden. Bonds held:{' '}
          {money(bonds)} USDC.
        </p>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        {rows.length === 0
          ? 'No orders in this round yet. '
          : `Unfilled at that price: ${money(now.offeredLeft)} euros offered, ${money(now.wantedLeft)} euros wanted. `}
        {market.phase === IMBALANCE &&
          imbalance &&
          (imbalance.sell_left > 0n
            ? `Makers may buy up to ${money(imbalance.sell_left + imbalance.matched)} euros in one order. `
            : imbalance.buy_left > 0n
              ? `Makers may sell up to ${money(imbalance.buy_left + imbalance.matched)} euros in one order. `
              : '')}
        Sizes are in euros. Prices are USDC per euro.
      </p>
    </>
  );
}
