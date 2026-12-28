import eur from 'cryptocurrency-icons/svg/color/eur.svg';
import usdc from 'cryptocurrency-icons/svg/color/usdc.svg';
import { cn } from '@/lib/utils';

const MARKS: Record<string, string> = { USDC: usdc, EUR: eur, EURC: eur, TESTEUR: eur };

/** A token by its mark: the euro and Circle's dollar, and a plain tile for anything else. */
export const TokenMark = ({ code, className }: { code: string; className?: string }) =>
  MARKS[code] ? (
    <img src={MARKS[code]} alt="" className={cn('size-7 shrink-0 rounded-full', className)} />
  ) : (
    <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold', className)}>
      {code.slice(0, 1)}
    </span>
  );

export const TokenPill = ({ code }: { code: string }) => (
  <span className="inline-flex items-center gap-2 rounded-full border bg-card py-1.5 pr-3.5 pl-1.5 text-[15px] font-semibold">
    <TokenMark code={code} />
    {code}
  </span>
);

/** Two marks side by side, the pair a venue trades. */
export const TokenPair = ({ base, quote }: { base: string; quote: string }) => (
  <span className="flex shrink-0 -space-x-2">
    <TokenMark code={base} className="size-8 ring-2 ring-card" />
    <TokenMark code={quote} className="size-8 ring-2 ring-card" />
  </span>
);
