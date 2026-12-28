import type { SizeRun } from '../config.ts';
import { UNIT } from '../lib/depth.ts';
import { money, percent, price } from '../lib/format.ts';
import { ContractLink, TxLink } from './TxLink.tsx';

/** The recorded large sale beside the best mainnet split for the same size: what each one costs in dollars. */
export function Compare({ run }: { run: SizeRun }) {
  const sold = BigInt(run.sold);
  const start = BigInt(run.reference.start_price);
  const worth = (sold * start) / UNIT;
  const got = (sold * BigInt(run.clearing_price)) / UNIT;
  const rows = [
    { name: 'Best split of EURC across mainnet venues', got: BigInt(run.reference.mainnet_usdc), kind: 'dollar' },
    { name: 'One Noon round, on testnet', got, kind: 'sun' },
  ].map((r) => ({ ...r, lost: worth - r.got }));
  const most = Math.max(...rows.map((r) => Number(r.lost)));
  const find = (start: string) => run.steps.find((s) => s.step.startsWith(start))?.hash;
  const sealed = find('seller seals');
  const revealed = find('seller reveals');

  return (
    <section className="panel" aria-labelledby="compare-h">
      <h2 id="compare-h">What it costs to sell {(sold / UNIT).toLocaleString('en-US')} euros</h2>
      <dl className="cost">
        {rows.map((r) => (
          <div key={r.name}>
            <dt>{r.name}</dt>
            <dd>
              <strong>{percent(Number(r.lost) / Number(worth))}</strong>
              <span>
                {money(r.lost)} USDC below the mainnet rate, {money(r.got)} received
              </span>
              <i className={r.kind} style={{ width: `${Math.max(0.6, (Number(r.lost) / most) * 100)}%` }} />
            </dd>
          </div>
        ))}
      </dl>
      <p>
        Every account in the round is ours, the seller and all three makers, and we chose the bids. It shows how the price forms at this size.
        No market maker has agreed to quote here.
      </p>
      <p className="muted small">
        Both are measured from {price(start)} USDC per euro, the rate for 100 EURC on mainnet at ledger {run.reference.mainnet_ledgers[0]}
        {run.reference.read_at && `, ${run.reference.read_at.slice(0, 16).replace('T', ' ')} UTC`}. Venues read: Stellar order book and classic pools,
        Aquarius, Soroswap, Phoenix.
        {sealed && revealed && (
          <>
            {' '}
            The sale was sealed <TxLink hash={sealed} />, opened after the cutoff <TxLink hash={revealed} />, and cleared on{' '}
            <ContractLink id={run.auction}>its own auction</ContractLink> <TxLink hash={find('clear ')!} />.
          </>
        )}
      </p>
    </section>
  );
}
