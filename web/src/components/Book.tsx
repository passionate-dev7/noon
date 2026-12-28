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

  const bar = (v: bigint, kind: 'euro' | 'dollar') =>
    v > 0n && (
      <span className={`bar ${kind}`}>
        <i style={{ width: `${Math.max(2, Number((v * 100n) / max))}%` }} />
        <b>{money(v)}</b>
      </span>
    );
  const row = (l: Level) => (
    <tr key={l.tick}>
      <td className="offered">{bar(l.offered, 'euro')}</td>
      <th scope="row">{price(at(l))}</th>
      <td>{bar(l.wanted, 'dollar')}</td>
    </tr>
  );

  return (
    <>
      <table className="book">
        <caption className="sr">Orders in this round by limit price, in euros</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="key euro" /> Euro orders
            </th>
            <th scope="col">Limit</th>
            <th scope="col">
              <span className="key dollar" /> Dollar orders
            </th>
          </tr>
        </thead>
        <tbody>
          {above.map(row)}
          <tr className="meet">
            <th colSpan={3} scope="row">
              <strong>{price(meetAt)}</strong>{' '}
              {matched === 0n
                ? 'reference price, nothing matches yet'
                : `${final ? 'clearing price' : 'price if it closed now'}, ${money(matched)} euros trade`}
            </th>
          </tr>
          {below.map(row)}
        </tbody>
      </table>
      {closed > 0 && (market.phase === ORDER || market.phase === REVEAL) && (
        <p className="muted small">
          {closed === 1 ? '1 sealed order is waiting. Its' : `${closed} sealed orders are waiting. Their`} side, size and limit are hidden. Bonds held:{' '}
          {money(bonds)} USDC.
        </p>
      )}
      <p className="muted small">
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
