import { useCallback, useEffect, useRef, useState } from 'react';
import { STEPS, UNIT, lossAgainst, readDepth, type Reading } from '../lib/depth.ts';
import { money, percent } from '../lib/format.ts';

const SIZES = [1_000, 10_000, 50_000, 100_000, 250_000];
const MIN = 100;
const MAX = 10_000_000;

export function Depth() {
  const [size, setSize] = useState(100_000);
  const [custom, setCustom] = useState('');
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const latest = useRef(0);

  const load = useCallback(async (n: number) => {
    const id = ++latest.current;
    setBusy(true);
    setError('');
    try {
      const r = await readDepth(BigInt(n) * UNIT);
      if (id === latest.current) setReading(r);
    } catch (err) {
      if (id !== latest.current) return;
      setReading(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (id === latest.current) setBusy(false);
    }
  }, []);
  useEffect(() => void load(size), [size, load]);

  const download = () => {
    const text = JSON.stringify(reading, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `noon-depth-${reading!.size / UNIT}-${reading!.toLedger}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const n = Number(custom);
  const valid = Number.isInteger(n) && n >= MIN && n <= MAX;
  const venue = (out: bigint | null, size: bigint, probeOut: bigint) =>
    out === null ? (
      'no route'
    ) : (
      <>
        {money(out)} <span className="muted">({percent(lossAgainst(out, size, probeOut))} lost)</span>
      </>
    );

  return (
    <section className="panel" aria-labelledby="depth-h">
      <h2 id="depth-h">What selling euros costs on Stellar mainnet right now</h2>
      <p className="muted">Pick how many EURC to turn into USDC. Read live, nothing is signed or sent.</p>
      <div className="sizes">
        {SIZES.map((s) => (
          <button key={s} type="button" className="seg" aria-pressed={s === size} onClick={() => setSize(s)}>
            {s.toLocaleString('en-US')}
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) setSize(n);
          }}
        >
          <label className="sr" htmlFor="size">
            Other size in EURC
          </label>
          <input id="size" inputMode="numeric" placeholder="Other size" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} />
          <button type="submit" className="seg" disabled={!valid}>
            Read
          </button>
        </form>
      </div>
      {custom && !valid && <p className="bad">Enter a whole number from {MIN} to {MAX.toLocaleString('en-US')}.</p>}
      <div aria-live="polite" aria-busy={busy}>
        {error && (
          <p className="bad" role="alert">
            {error}{' '}
            <button type="button" className="link" onClick={() => void load(size)}>
              Try again
            </button>
          </p>
        )}
        {busy && <p className="muted">Asking both venues for {size.toLocaleString('en-US')} EURC in {STEPS} steps.</p>}
        {!busy && reading && (
          <>
            <p className="loss">
              <strong>{percent(reading.loss)}</strong> lost on {(reading.size / UNIT).toLocaleString('en-US')} EURC, even when split the best way
            </p>
            <dl className="facts">
              <dt>Best split gets</dt>
              <dd>{money(reading.split.out)} USDC</dd>
              <dt>Split</dt>
              <dd>
                {(reading.split.pathSteps * 100) / STEPS}% path payment, {((STEPS - reading.split.pathSteps) * 100) / STEPS}% Aquarius
              </dd>
              <dt>Stellar DEX and pools (path payment) alone</dt>
              <dd>{venue(reading.path, reading.size, reading.probeOut)}</dd>
              <dt>Aquarius alone</dt>
              <dd>{venue(reading.aqua, reading.size, reading.probeOut)}</dd>
              <dt>Read at</dt>
              <dd>
                ledger {reading.fromLedger === reading.toLedger ? reading.toLedger : `${reading.fromLedger} to ${reading.toLedger}`}, {reading.readAt.slice(0, 19).replace('T', ' ')} UTC
              </dd>
            </dl>
            <p className="muted small">
              Loss is measured against the rate a 100 EURC order gets at the same moment. This live reading asks path payments and Aquarius; scripts/depth.mjs in the repository also reads Soroswap and Phoenix.
            </p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => void load(size)}>
                Read again
              </button>
              <button type="button" className="ghost" onClick={download}>
                Download raw responses
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

