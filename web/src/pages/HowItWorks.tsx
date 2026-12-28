import { PHASES, clock, local } from '../lib/day.ts';
import { Link } from '../router.tsx';

export function HowItWorks() {
  return (
    <>
      <div className="lead">
        <h1>All day to order, one minute that counts</h1>
        <p>Small orders do not move a market. Big ones do. An auction puts them all in one place, at one time.</p>
      </div>
      <ol className="hours">
        {PHASES.map((p, i) => (
          <li key={p.name}>
            <p className="hour">
              {clock(p.from)} <span>UTC{i ? '' : ' the day before'}, {local(p.from)} your time</span>
            </p>
            <div>
              <h2>{p.name}</h2>
              <p>{p.says}</p>
            </div>
          </li>
        ))}
      </ol>
      <section className="extra" aria-label="Words to know">
        <div>
          <h2>Open order</h2>
          <p>Public as soon as you send it. You can cancel until orders close.</p>
        </div>
        <div>
          <h2>Sealed order</h2>
          <p>The public sees a fingerprint of your order and a 1% deposit, the bond. Open the order in time and the bond comes back.</p>
        </div>
        <div>
          <h2>Limit</h2>
          <p>The worst price you accept. It protects you from a bad price, not from being seen.</p>
        </div>
      </section>
      <p className="actions">
        <Link className="btn sun" to="/replay">
          Watch a round
        </Link>
        <Link className="btn" to="/trade">
          Read this before you trade
        </Link>
      </p>
    </>
  );
}
