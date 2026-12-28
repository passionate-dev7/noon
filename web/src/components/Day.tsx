import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBox } from '../lib/box.ts';
import { PHASES, clock, local, phaseAt } from '../lib/day.ts';

const GROUND = 706;
const POLE = 720;
const REACH = 52;
const isDay = (hour: number) => hour > 6 && hour < 18;

/** The sun over the ground, and a pole whose shadow is shortest at noon. */
function Field({ hour }: { hour: number }) {
  const { ref, small, viewBox } = useBox();
  const day = isDay(hour);
  const angle = ((hour - 6) / 12) * Math.PI;
  const x = POLE - Math.cos(angle) * (small ? 190 : 610);
  const y = GROUND - Math.sin(angle) * (small ? 150 : 430);
  const r = small ? 46 : 104;
  const pole = small ? 66 : 128;
  const tip = Math.max(-640, Math.min(640, ((12 - hour) * (small ? 26 : 62)) / Math.max(0.06, Math.sin(angle))));
  // the far end is square to the shadow, so it keeps its width at any hour
  const length = Math.hypot(tip, REACH);
  const nx = (-REACH / length) * 9;
  const ny = (tip / length) * 9;
  return (
    <svg className="field" ref={ref} viewBox={viewBox} aria-hidden="true">
      <circle cx={x} cy={y} r={r} fill={day ? '#fff' : '#ffd21f'} />
      <rect className="earth" x="-3000" y={GROUND} width="7440" height="200" />
      {day && (
        <polygon
          className="pole"
          points={`${POLE - 7},${GROUND} ${POLE + 7},${GROUND} ${POLE + tip - nx},${GROUND + REACH - ny} ${POLE + tip + nx},${GROUND + REACH + ny}`}
        />
      )}
      <rect className="pole" x={POLE - 7} y={GROUND - pole} width="14" height={pole} />
    </svg>
  );
}

export function Day({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  const [hour, setHour] = useState(() => (Date.now() / 3_600_000) % 24);
  const touched = useRef(false);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let start = 0;
    // from sunrise to the hour it is now
    const end = (Date.now() / 3_600_000 - 6) % 24;
    const tick = (now: number) => {
      start ||= now;
      if (touched.current) return;
      const p = Math.min(1, (now - start) / 2200);
      setHour((6.4 + (end - 0.4) * (1 - (1 - p) ** 3)) % 24);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  const phase = phaseAt(hour);
  const move = (h: number) => {
    touched.current = true;
    setHour(h);
  };
  return (
    <section className={isDay(hour) ? 'day' : 'day night'} aria-label="A day of the auction">
      <div className="day-field">
        <Field hour={hour} />
        <div className="wrap day-copy">
          <div>{children}</div>
          {aside}
        </div>
      </div>
      <div className="day-read">
        <div className="wrap">
          <div className="day-now">
            <label htmlFor="hour">{clock(hour)} UTC</label>
            <p>
              <b>{PHASES[phase].name}.</b> {PHASES[phase].says}
            </p>
          </div>
          <input
            id="hour"
            type="range"
            min="0"
            max="23.75"
            step="0.25"
            value={hour}
            aria-valuetext={`${clock(hour)} UTC, ${PHASES[phase].name}`}
            onChange={(e) => move(Number(e.target.value))}
          />
          <ol className="day-phases">
            {PHASES.map((p, i) => (
              <li key={p.name}>
                <button type="button" aria-pressed={i === phase} onClick={() => move(Math.ceil(p.from * 4) / 4)}>
                  <b>{clock(p.from)}</b> {p.name}
                  <span>
                    {i ? '' : 'the day before, '}
                    {local(p.from)} your time
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
