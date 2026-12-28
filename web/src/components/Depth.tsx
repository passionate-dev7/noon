import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, Download, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { STEPS, UNIT, lossAgainst, readDepthShared, type Reading } from '../lib/depth.ts';
import { money, percent } from '../lib/format.ts';
import { TableBody } from '@/components/ui/table';
import { Impact } from './Impact.tsx';
import { RECORDED, RECORDED_SIZE, stamp } from './recorded.ts';
import { Notice, Records, RecordHead, Seg, Status, Td, Th, Ticket, Tr } from './site.tsx';
import { TokenPair, TokenPill } from './Token.tsx';

const SIZES = [1_000, 10_000, 50_000, 100_000, 250_000];
const MIN = 100;
const MAX = 10_000_000;

export function Depth() {
  const [size, setSize] = useState(100_000);
  const [custom, setCustom] = useState('');
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState('');
  const [stand, setStand] = useState<typeof RECORDED>(null);
  const [busy, setBusy] = useState(true);
  const latest = useRef(0);

  const load = useCallback(async (n: number, fresh = false) => {
    const id = ++latest.current;
    setBusy(true);
    setError('');
    setStand(null);
    try {
      const r = await readDepthShared(BigInt(n) * UNIT, fresh);
      if (id === latest.current) setReading(r);
    } catch (err) {
      if (id !== latest.current) return;
      setReading(null);
      setStand(n === RECORDED_SIZE ? RECORDED : null);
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
  const venue = (out: bigint | null, size: bigint, probeOut: bigint) => ({
    gets: out === null ? 'no route' : `${money(out)} USDC`,
    lost: out === null ? '' : percent(lossAgainst(out, size, probeOut)),
  });
  const well = 'flex items-center justify-between gap-3 rounded-lg border bg-muted px-4 py-4';
  const shown = busy ? null : reading ? { out: reading.split.out, loss: reading.loss } : stand;
  const status = busy ? <Status tone="idle">Reading mainnet</Status> : stand ? <Status tone="warn">Recorded read</Status> : error ? <Status tone="bad">No answer</Status> : <Status tone="good">Read live</Status>;

  const rows = reading && [
    {
      key: 'best',
      name: 'Best split',
      sub: `${(reading.split.pathSteps * 100) / STEPS}% on Stellar’s exchange and pools, ${((STEPS - reading.split.pathSteps) * 100) / STEPS}% on Aquarius`,
      gets: `${money(reading.split.out)} USDC`,
      lost: percent(reading.loss),
    },
    { key: 'path', name: 'Stellar’s exchange and pools alone', sub: 'One venue, one route', ...venue(reading.path, reading.size, reading.probeOut) },
    { key: 'aqua', name: 'Aquarius alone', sub: 'One venue, one route', ...venue(reading.aqua, reading.size, reading.probeOut) },
  ];

  return (
    <div className="mt-10 grid items-start gap-x-10 gap-y-8 lg:grid-cols-[440px_1fr]">
      <Ticket id="depth-h" title="Pick a size" aside={status}>
        <div className="relative grid gap-2">
          <div className={well}>
            <div className="min-w-0 text-sm text-muted-foreground">
              You sell
              <output className="mt-1 block text-[30px] leading-9 font-semibold tracking-[-0.02em] text-foreground tabular-nums">{size.toLocaleString('en-US')}</output>
            </div>
            <TokenPill code="EURC" />
          </div>
          <span aria-hidden="true" className="absolute top-1/2 left-1/2 grid size-9 -translate-1/2 place-items-center rounded-lg border bg-card">
            <ArrowDown className="size-4" />
          </span>
          <div className={well}>
            <div className="min-w-0 flex-1 text-sm text-muted-foreground">
              You get, best split
              {shown ? (
                <output className="mt-1 block truncate text-[30px] leading-9 font-semibold tracking-[-0.02em] text-foreground tabular-nums">{money(shown.out)}</output>
              ) : (
                <Skeleton className="mt-2 mb-1 h-7 w-40" />
              )}
            </div>
            <TokenPill code="USDC" />
          </div>
        </div>
        <Impact read={shown} />
        {stand && !busy && <p className="mt-3 text-sm text-muted-foreground">Recorded read, {stamp(stand.at)}.</p>}
        <div role="group" aria-label="Size in EURC" className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5">
          {SIZES.map((s) => (
            <Seg key={s} aria-pressed={s === size} onClick={() => setSize(s)} className="px-0">
              {s.toLocaleString('en-US')}
            </Seg>
          ))}
        </div>
        <form
          className="mt-5 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) setSize(n);
          }}
        >
          <Label htmlFor="size" className="text-sm text-muted-foreground">
            Other size in EURC
          </Label>
          <div className="flex gap-2">
            <Input id="size" className="h-11 text-[15px]" inputMode="numeric" placeholder="Other size" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} />
            <Seg type="submit" disabled={!valid} className="px-5">
              Read
            </Seg>
          </div>
        </form>
        {custom && !valid && (
          <Notice tone="bad" className="mt-3">
            Enter a whole number from {MIN} to {MAX.toLocaleString('en-US')}.
          </Notice>
        )}
      </Ticket>

      <section aria-live="polite" aria-busy={busy} aria-label="Reading" className="min-w-0">
        {error && (
          <Notice tone={stand ? 'warn' : 'bad'} role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {error}
            {stand && ` The recorded read of ${stamp(stand.at)} is shown instead.`}
            <Button type="button" variant="outline" size="sm" className="h-11" onClick={() => void load(size, true)}>
              Try again
            </Button>
          </Notice>
        )}
        {busy && (
          <div>
            <p className="text-[15px] text-muted-foreground">
              Asking both venues for {size.toLocaleString('en-US')} EURC in {STEPS} steps.
            </p>
            <div className="mt-5 grid gap-3">
              <Skeleton className="h-[68px] w-full" />
              <Skeleton className="h-[68px] w-full" />
              <Skeleton className="h-[68px] w-full" />
            </div>
          </div>
        )}
        {!busy && reading && rows && (
          <>
            <h2 className="font-sans text-[22px] leading-8 font-semibold tracking-[-0.01em]">
              {percent(reading.loss)} lost on {(reading.size / UNIT).toLocaleString('en-US')} EURC, even when split the best way
            </h2>
            <div className="mt-6 overflow-hidden rounded-2xl border bg-card">
              <Records>
                <RecordHead>
                  <Tr className="hover:bg-transparent md:h-11">
                    <Th>Route</Th>
                    <Th className="text-right">Gets</Th>
                    <Th className="text-right">Lost</Th>
                  </Tr>
                </RecordHead>
                <TableBody>
                  {rows.map((r) => (
                    <Tr key={r.key}>
                      <Td className="max-md:col-span-2">
                        <span className="flex items-center gap-3">
                          <TokenPair base="EURC" quote="USDC" />
                          <span className="min-w-0">
                            <span className="block font-medium">{r.name}</span>
                            <span className="block text-sm whitespace-normal text-muted-foreground">{r.sub}</span>
                          </span>
                        </span>
                      </Td>
                      <Td label="Gets" className="md:text-right tabular-nums">
                        {r.gets}
                      </Td>
                      <Td label="Lost" className="md:text-right tabular-nums">
                        {r.lost || '-'}
                      </Td>
                    </Tr>
                  ))}
                </TableBody>
              </Records>
            </div>
            <p className="mt-5 text-[15px] text-muted-foreground">
              Read at ledger {reading.fromLedger === reading.toLedger ? reading.toLedger : `${reading.fromLedger} to ${reading.toLedger}`}, {reading.readAt.slice(0, 19).replace('T', ' ')} UTC.
            </p>
            <p className="mt-4 max-w-[64ch] text-sm leading-6 text-muted-foreground">
              The loss is compared with what a 100 euro sale gets at the same moment. This live reading asks Stellar’s exchange and pools, and Aquarius; run/depth.mjs in the repository also reads Soroswap and Phoenix.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button type="button" size="lg" onClick={() => void load(size, true)}>
                <RotateCw /> Read again
              </Button>
              <Button type="button" size="lg" variant="outline" onClick={download}>
                <Download /> Download raw responses
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
