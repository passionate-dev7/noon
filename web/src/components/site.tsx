import type { ComponentProps, ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronDown, X } from 'lucide-react';
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export const Wrap = ({ className, ...p }: ComponentProps<'div'>) => <div className={cn('mx-auto w-full max-w-[1200px] px-5 sm:px-8', className)} {...p} />;

/** The top of an inner page: what it is, one sentence, and the figures that matter on the right. */
export function PageHead({ title, children, figures }: { title: ReactNode; children?: ReactNode; figures?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-8 border-b pt-12 pb-9 sm:pt-16">
      <div className="max-w-[640px]">
        <h1 className="text-[34px] leading-[1.12] font-normal tracking-[-0.02em] sm:text-[44px]">{title}</h1>
        {children && <div className="mt-4 text-[17px] leading-7 text-muted-foreground">{children}</div>}
      </div>
      {figures && <dl className="flex flex-wrap gap-x-12 gap-y-5">{figures}</dl>}
    </div>
  );
}

export const Figure = ({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) => (
  <div>
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.02em] tabular-nums">{children}</dd>
    {note && <dd className="mt-0.5 text-[13px] text-muted-foreground">{note}</dd>}
  </div>
);

/** A section head in two columns: the title left, the sentence that explains it right. */
export const SectionHead = ({ title, id, children }: { title: ReactNode; id?: string; children?: ReactNode }) => (
  <div className="mb-9 grid items-end gap-x-12 gap-y-3 md:grid-cols-2">
    <h2 id={id} className="text-[28px] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[34px]">
      {title}
    </h2>
    {children && <p className="max-w-[52ch] text-[17px] leading-7 text-muted-foreground">{children}</p>}
  </div>
);

/** A label and its value on one line. */
export const Row = ({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) => (
  <div className={cn('flex items-baseline justify-between gap-6 text-[15px]', strong && 'font-semibold')}>
    <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
    <dd className="text-right tabular-nums">{children}</dd>
  </div>
);

const TONES = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', idle: 'bg-muted-foreground/50' };
export const Status = ({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) => (
  <span className="inline-flex items-center gap-2 text-sm text-muted-foreground md:whitespace-nowrap">
    <span aria-hidden="true" className={cn('size-2 rounded-full', TONES[tone])} />
    {children}
  </span>
);

export const Out = ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className={cn('inline-flex items-center gap-1 underline decoration-border underline-offset-4 hover:decoration-current', className)}>
    {children}
    <ArrowUpRight aria-hidden="true" className="size-3.5" />
  </a>
);

/** A choice that stays chosen: the active one carries the yellow. */
export const Seg = ({ className, ...p }: ComponentProps<'button'>) => (
  <button
    type="button"
    className={cn(
      'inline-flex h-11 items-center justify-center rounded-lg border bg-card px-4 text-[15px] font-medium text-muted-foreground transition-transform outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-pressed:border-foreground aria-pressed:bg-brand-soft aria-pressed:text-foreground',
      className,
    )}
    {...p}
  />
);

/** The card a form or a live reading sits in, like a swap card: a title row, then the body. */
export function Ticket({ title, id, aside, flat, pad = true, className, children }: { title: ReactNode; id: string; aside?: ReactNode; flat?: boolean; pad?: boolean; className?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0 rounded-2xl border bg-card', !flat && 'shadow-[0_1px_2px_rgb(16_24_40/0.04),0_24px_48px_-24px_rgb(16_24_40/0.16)]', className)}>
      <div className="flex min-h-[60px] flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-5 py-3 sm:px-6">
        <h2 id={id} className="font-sans text-[17px] font-semibold tracking-[-0.01em]">
          {title}
        </h2>
        {aside}
      </div>
      <div className={cn(pad && 'p-5 sm:p-6')}>{children}</div>
    </section>
  );
}

const NOTES = { info: 'bg-muted text-muted-foreground', good: 'bg-good-soft text-good', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad' };
export const Notice = ({ tone = 'info', className, ...p }: ComponentProps<'p'> & { tone?: keyof typeof NOTES }) => (
  <p className={cn('rounded-lg px-4 py-3 text-[15px] leading-6', NOTES[tone], className)} {...p} />
);

export type StepItem = { key: string | number; title: ReactNode; note?: ReactNode; aside?: ReactNode; state: 'done' | 'now' | 'next' | 'bad' };
const MARK = {
  done: 'border-foreground bg-foreground text-background',
  now: 'border-foreground bg-brand text-brand-foreground',
  next: 'bg-card text-muted-foreground',
  bad: 'border-bad bg-bad-soft text-bad',
};
/** A vertical stepper: a number or a check, the step, one line, and its transaction link. */
export const Steps = ({ items, label, live }: { items: StepItem[]; label?: string; live?: boolean }) => (
  <ol aria-label={label} aria-live={live ? 'polite' : undefined}>
    {items.map((s, i) => (
      <li key={s.key} className={cn('relative grid grid-cols-[28px_1fr] gap-x-4', i < items.length - 1 && 'pb-6')}>
        {i < items.length - 1 && <span aria-hidden="true" className="absolute top-8 bottom-1 left-[13.5px] w-px bg-border" />}
        <span aria-hidden="true" className={cn('relative grid size-7 place-items-center rounded-full border text-[13px] font-semibold tabular-nums', MARK[s.state])}>
          {s.state === 'done' ? <Check className="size-4" /> : s.state === 'bad' ? <X className="size-4" /> : i + 1}
        </span>
        <div className={cn('min-w-0 pt-0.5 text-[15px] leading-6', s.state === 'bad' && 'text-bad')}>
          <div className={cn('font-medium', s.state === 'next' && 'text-muted-foreground')}>{s.title}</div>
          {s.note && <div className="text-muted-foreground">{s.note}</div>}
          {s.aside && <div className="mt-0.5">{s.aside}</div>}
        </div>
      </li>
    ))}
  </ol>
);

/** A table of records: on a phone each row stacks into a card with its labels. */
export const Records = ({ className, ...p }: ComponentProps<typeof Table>) => <Table className={cn('max-md:block max-md:[&_tbody]:block', className)} {...p} />;
export const RecordHead = ({ className, ...p }: ComponentProps<typeof TableHeader>) => <TableHeader className={cn('max-md:sr-only', className)} {...p} />;
export const Th = ({ className, ...p }: ComponentProps<typeof TableHead>) => <TableHead className={cn('h-11 px-4 text-[13px] font-normal text-muted-foreground', className)} {...p} />;
export const Tr = ({ className, ...p }: ComponentProps<typeof TableRow>) => (
  <TableRow className={cn('md:h-[68px] max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:p-4', className)} {...p} />
);
export const Td = ({ label, className, ...p }: ComponentProps<typeof TableCell> & { label?: string }) => (
  <TableCell
    data-label={label}
    className={cn('px-4 py-3 text-[15px] max-md:block max-md:p-0 max-md:whitespace-normal max-md:before:mb-0.5 max-md:before:block max-md:before:text-[13px] max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]', className)}
    {...p}
  />
);

/** A native expander: the short version stays on the page, the full text opens under it. */
export const Disclosure = ({ summary, open, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) => (
  <details open={open || undefined} className="group border-t pt-1">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-medium [&::-webkit-details-marker]:hidden">
      {summary}
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
    </summary>
    <div className="pt-3">{children}</div>
  </details>
);
