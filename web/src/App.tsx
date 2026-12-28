import { useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { Replay } from './components/Replay.tsx';
import { Notice, Wrap } from './components/site.tsx';
import { ContractLink } from './components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from './config.ts';
import { PAGES } from './pages.ts';
import { Agent } from './pages/Agent.tsx';
import { Cost } from './pages/Cost.tsx';
import { Home } from './pages/Home.tsx';
import { HowItWorks } from './pages/HowItWorks.tsx';
import { Rounds } from './pages/Rounds.tsx';
import { Trade } from './pages/Trade.tsx';
import { Try } from './pages/Try.tsx';
import { Link, usePath } from './router.tsx';

const NAV = [
  ['/how-it-works', 'How it works'],
  ['/cost', 'What selling costs'],
  ['/replay', 'A round, replayed'],
  ['/rounds', 'Rounds'],
  ['/trade', 'Trade'],
  ['/agent', 'Agent'],
];

function page(path: string) {
  if (path === '/how-it-works') return <HowItWorks />;
  if (path === '/cost') return <Cost />;
  if (path === '/replay') return DEPLOYMENT?.sizeRun ? <Replay run={DEPLOYMENT.sizeRun} /> : <Notice tone="bad">{LOAD_ERROR}</Notice>;
  if (path === '/rounds') return <Rounds />;
  if (path === '/trade') return <Trade />;
  if (path === '/agent') return <Agent />;
  if (path === '/try') return <Try />;
  return <Home />;
}

const Brand = () => (
  <Link className="flex min-h-11 items-center gap-2.5 text-[19px] font-semibold tracking-[-0.02em]" to="/">
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <circle cx="12" cy="12" r="11" className="fill-brand" />
      <path d="M6 12h12" stroke="#0f0f0f" strokeWidth="2" strokeLinecap="round" />
    </svg>
    Noon
  </Link>
);

const FOOT = [
  ['Learn', [['/how-it-works', 'How it works'], ['/cost', 'What selling costs'], ['/replay', 'A round, replayed']]],
  ['Use', [['/try', 'Try it'], ['/trade', 'Trade'], ['/agent', 'Agent']]],
] as const;

export function App() {
  const asked = usePath();
  const path = PAGES.some((p) => p.path === asked) ? asked : '/';
  const [open, setOpen] = useState(false);
  useEffect(() => {
    document.title = PAGES.find((p) => p.path === path)!.title;
    setOpen(false);
  }, [path]);
  const foot = 'inline-flex min-h-11 items-center text-[15px] text-muted-foreground transition-colors hover:text-foreground';
  return (
    <>
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2" href="#main">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
        <Wrap className="flex h-[72px] items-center gap-8">
          <Brand />
          <nav aria-label="Main" className="hidden flex-1 items-center gap-1 xl:flex">
            {NAV.map(([to, label]) => (
              <Link
                key={to}
                to={to}
                aria-current={path === to ? 'page' : undefined}
                className={cn('rounded-md px-3 py-2 text-[15px] font-medium text-muted-foreground transition-colors hover:text-foreground', path === to && 'text-foreground')}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2.5">
            <span className="mr-1 hidden rounded-full border px-2.5 py-1 text-[13px] text-muted-foreground 2xl:inline">Stellar testnet</span>
            <Button asChild variant="outline" className="hidden h-11 sm:inline-flex">
              <Link to="/trade">Trade</Link>
            </Button>
            <Button asChild className="h-11">
              <Link to="/try">Try it</Link>
            </Button>
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 xl:hidden" aria-label="Menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent aria-describedby={undefined}>
                <SheetTitle className="px-6 pt-6">Menu</SheetTitle>
                <nav aria-label="Menu" className="grid px-3">
                  {NAV.map(([to, label]) => (
                    <Link key={to} to={to} aria-current={path === to ? 'page' : undefined} className="rounded-md px-3 py-3 text-lg font-medium aria-[current=page]:bg-muted">
                      {label}
                    </Link>
                  ))}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </Wrap>
      </header>
      <main id="main" tabIndex={-1} className="min-h-[70svh] outline-none">
        {path === '/' ? page(path) : <Wrap className="pb-24">{page(path)}</Wrap>}
      </main>
      <footer className="border-t bg-card">
        <Wrap className="grid gap-10 py-14 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <Brand />
            <p className="mt-4 max-w-[34ch] text-[15px] text-muted-foreground">One auction a day for the euro on Stellar. One price for everyone who trades.</p>
          </div>
          {FOOT.map(([head, links]) => (
            <nav key={head} aria-label={head} className="grid content-start gap-2.5">
              <h2 className="font-sans text-[15px] font-semibold">{head}</h2>
              {links.map(([to, label]) => (
                <Link key={to} to={to} className={foot}>
                  {label}
                </Link>
              ))}
            </nav>
          ))}
          <nav aria-label="Check" className="grid content-start gap-2.5">
            <h2 className="font-sans text-[15px] font-semibold">Check</h2>
            <Link to="/rounds" className={foot}>
              Rounds
            </Link>
            <a href="https://github.com/passionate-dev7/noon" target="_blank" rel="noreferrer" className={foot}>
              Source
            </a>
            {DEPLOYMENT && (
              <ContractLink id={DEPLOYMENT.daily} className={foot}>
                Auction contract
              </ContractLink>
            )}
          </nav>
        </Wrap>
        <Wrap>
          <p className="border-t py-6 text-sm text-muted-foreground">
            Open orders are public, sealed ones until they are revealed. Everyone sees the leftover size before the price is set. A limit protects you from a bad price, not
            from being seen. Auctions run on testnet. Mainnet figures are read only.
          </p>
        </Wrap>
      </footer>
    </>
  );
}
