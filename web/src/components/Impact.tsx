import { Skeleton } from '@/components/ui/skeleton';
import { percent } from '../lib/format.ts';
import { fairUsdc } from './fair.ts';
import { Row } from './site.tsx';

/** The loss on a size, read against the same euros at the 100 euro rate. Both figures come from one live read. */
export function Impact({ read }: { read: { out: bigint; loss: number } | null }) {
  const fair = read ? fairUsdc(read.out, read.loss) : null;
  return (
    <div className="mt-4 rounded-lg border px-4 py-4" aria-live="polite">
      <p className="flex items-baseline justify-between gap-3 text-[15px] text-muted-foreground">
        Lost on this size
        {read ? <strong className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-bad tabular-nums">{percent(read.loss)}</strong> : <Skeleton className="h-7 w-20" />}
      </p>
      <dl className="mt-3 grid gap-2.5">
        <Row label="At the 100 euro rate">{read && fair ? `${Math.round(fair).toLocaleString('en-US')} USDC` : ''}</Row>
        <Row label="USDC gone">{read && fair ? Math.round(fair - Number(read.out) / 1e7).toLocaleString('en-US') : ''}</Row>
      </dl>
    </div>
  );
}
