import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHead, SectionHead } from '../components/site.tsx';
import { DEPLOYMENT } from '../config.ts';
import { money, percent, price } from '../lib/format.ts';
import { replay } from '../lib/replay.ts';
import { Link } from '../router.tsx';

const WORDS = [
  ['Open order', 'Public as soon as you send it. You can cancel until orders close.'],
  ['Sealed order', 'The public sees a fingerprint of your order and a 1% deposit, the bond. Open the order in time and the bond comes back.'],
  ['Limit', 'The worst price you accept. It protects you from a bad price, not from being seen.'],
];

const run = DEPLOYMENT?.sizeRun;
const r = run && replay(run);
const euros = (v: bigint) => money(v).replace(/\.00$/, '');
const below = (bps: number) => `${bps / 100}% below the reference price`;

export function HowItWorks() {
  const steps = r && [
    ['The sale is sealed', `The seller locks a ${money(r.bond)} USDC bond. The public sees a fingerprint of the order, not its side, size or limit.`],
    ['Ordering closes', `The sale opens: ${euros(r.sold)} euros, at worst ${below(r.seller.under)}. The reference price is ${price(r.reference)}.`],
    ['Makers bid', r.bids.map((b, i) => `Maker ${'ABC'[i]} bids for ${euros(b.amount)} euros at ${below(b.under)}.`).join(' ')],
    ['One price', `All ${euros(r.sold)} euros trade at ${price(r.price)} USDC per euro, the same for everyone. The seller gets ${money(r.got)} USDC, ${percent(r.lost)} below the mainnet rate with bids we chose.`],
    ['The same size on mainnet', `Quoted that day: ${money(r.mainnet)} USDC, ${percent(r.mainnetLost)} below the 100 euro rate.`],
  ];
  return (
    <>
      <PageHead title="Order all day. One price at 12:00.">Small orders do not move a market. Big ones do. An auction puts them all in one place, at one time.</PageHead>
      {steps && (
        <section className="mt-12" aria-labelledby="ex-h">
          <SectionHead id="ex-h" title="One recorded sale, step by step">
            A testnet round recorded {run!.run_at.slice(0, 10)}. Every account in it was ours and we chose the bids.
          </SectionHead>
          <ol className="overflow-hidden rounded-2xl border bg-card">
            {steps.map(([name, says], i) => (
              <li key={name} className="grid gap-x-10 gap-y-1 border-b px-5 py-6 last:border-0 sm:px-6 md:grid-cols-[240px_1fr]">
                <p className="text-[17px] font-semibold">
                  <span className="mr-2 text-muted-foreground tabular-nums">{i + 1}</span>
                  {name}
                </p>
                <p className="max-w-[60ch] text-[15px] leading-6 text-muted-foreground tabular-nums">{says}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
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
