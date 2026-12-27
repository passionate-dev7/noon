import { priceAt, type Imbalance, type Market, type RoundResult } from '../lib/auction.ts';
import { levels, type Level } from '../lib/book.ts';
import { money, price } from '../lib/format.ts';
import type { Live } from '../lib/live.ts';

function Meet({ market, imbalance, result }: { market: Market; imbalance: Imbalance; result: RoundResult | null }) {
  const final = result && result.matched > 0n;
  const matched = final ? result.matched : imbalance.matched;
  return (
    <tr className="meet">
      <th colSpan={3} scope="row">
        {matched > 0n ? (
          <>
            <strong>{price(final ? result.price : imbalance.price)}</strong> {final ? 'clearing price' : 'price if it closed now'},{' '}
            {money(matched)} euros trade
          </>
        ) : (
          <>
            <strong>{price(market.reference)}</strong> reference price, nothing matches yet
          </>
        )}
      </th>
    </tr>
  );
}

export function Book({ live }: { live: Live }) {
  const { market, imbalance, result } = live;
  const rows = levels(live.orders);
  const max = rows.reduce((m, l) => (l.offered > m ? l.offered : l.wanted > m ? l.wanted : m), 1n);
  const meetAt = result && result.matched > 0n ? result.price : imbalance.price;
  const at = (l: Level) => priceAt(market, l.tick - 50);
  const above = rows.filter((l) => at(l) > meetAt);
  const below = rows.filter((l) => at(l) <= meetAt);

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
          <Meet market={market} imbalance={imbalance} result={result} />
          {below.map(row)}
        </tbody>
      </table>
      <p className="muted small">
        {rows.length === 0
          ? 'No orders in this round yet. '
          : `Unfilled at that price: ${money(imbalance.sell_left)} euros offered, ${money(imbalance.buy_left)} euros wanted. `}
        Sizes are in euros. Prices are USDC per euro.
      </p>
    </>
  );
}
