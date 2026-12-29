import { useEffect, useState } from 'react';
import { duration, utc } from '../lib/format.ts';
import { IMBALANCE, ORDER, REVEAL, type Market } from '../lib/auction.ts';

export function useNow() {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 500);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function Clock({ market, periodSecs }: { market: Market; periodSecs: bigint }) {
  const now = useNow();
  const [end, label, next] =
    market.phase === ORDER
      ? [Number(market.order_ends_at), 'until orders close', 'Anyone can send an order now.']
      : market.phase === REVEAL
        ? [Number(market.reveal_ends_at), 'until sealed orders must open', 'Sealed orders open now. No new order can come in.']
        : market.phase === IMBALANCE
          ? [Number(market.imbalance_ends_at), 'until makers close', 'Makers are filling what is left over.']
          : [Number(market.round_ends_at), 'until the next round', 'This round is closed. New orders open in the next one.'];
  const left = end - now;
  // the dial empties towards the cutoff
  const share = Math.min(1, Math.max(0, left / Number(periodSecs)));
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 40 40" aria-hidden="true" className="size-14 shrink-0">
        <circle cx="20" cy="20" r="16" fill="none" strokeWidth="3" className="stroke-border" />
        <circle cx="20" cy="20" r="16" fill="none" strokeWidth="3" strokeLinecap="round" className="stroke-foreground" pathLength="1" strokeDasharray={`${share} 1`} transform="rotate(-90 20 20)" />
      </svg>
      <div className="min-w-0">
        <p className="text-[17px] font-semibold tabular-nums">
          {left > 0 ? duration(left) : 'now'} <span className="text-[15px] font-normal text-muted-foreground">{label}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          Round {String(market.round)}. {next} Cutoff {utc(end)}.
        </p>
      </div>
    </div>
  );
}
