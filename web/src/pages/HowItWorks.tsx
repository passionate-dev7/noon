import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHead, SectionHead } from '../components/site.tsx';
import { PHASES, clock, local } from '../lib/day.ts';
import { Link } from '../router.tsx';

const WORDS = [
  ['Open order', 'Public as soon as you send it. You can cancel until orders close.'],
  ['Sealed order', 'The public sees a fingerprint of your order and a 1% deposit, the bond. Open the order in time and the bond comes back.'],
  ['Limit', 'The worst price you accept. It protects you from a bad price, not from being seen.'],
];

export function HowItWorks() {
  return (
    <>
      <PageHead title="All day to order, one minute that counts">Small orders do not move a market. Big ones do. An auction puts them all in one place, at one time.</PageHead>
      <ol className="mt-10 overflow-hidden rounded-2xl border bg-card">
        {PHASES.map((p, i) => (
          <li key={p.name} className="grid gap-x-10 gap-y-1 border-b px-5 py-6 last:border-0 sm:px-6 md:grid-cols-[240px_1fr]">
            <p className="text-[17px] font-semibold tabular-nums">
              {clock(p.from)} UTC
              <span className="block text-[15px] font-normal text-muted-foreground">
                {i ? '' : 'The day before, '}
                {local(p.from)} your time
              </span>
            </p>
            <div>
              <h2 className="font-sans text-[17px] font-semibold">{p.name}</h2>
              <p className="mt-1 max-w-[56ch] text-[15px] leading-6 text-muted-foreground">{p.says}</p>
            </div>
          </li>
        ))}
      </ol>
      <section className="mt-16" aria-labelledby="words-h">
        <SectionHead id="words-h" title="Words to know" />
        <dl className="border-t">
          {WORDS.map(([term, says]) => (
            <div key={term} className="grid gap-x-10 gap-y-1 border-b py-5 md:grid-cols-[240px_1fr]">
              <dt className="text-[17px] font-semibold">{term}</dt>
              <dd className="max-w-[56ch] text-[15px] leading-6 text-muted-foreground">{says}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="mt-10 flex flex-wrap gap-3">
        <Button asChild size="lg">
          <Link to="/replay">
            Watch a round <ArrowRight />
          </Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link to="/trade">Read this before you trade</Link>
        </Button>
      </div>
    </>
  );
}
