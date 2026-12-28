import { useEffect, useRef } from 'react';
import { Replay } from './components/Replay.tsx';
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
  if (path === '/replay') return DEPLOYMENT?.sizeRun ? <Replay run={DEPLOYMENT.sizeRun} /> : <p className="bad">{LOAD_ERROR}</p>;
  if (path === '/rounds') return <Rounds />;
  if (path === '/trade') return <Trade />;
  if (path === '/agent') return <Agent />;
  if (path === '/try') return <Try />;
  return <Home />;
}

const Links = ({ path }: { path: string }) =>
  NAV.map(([to, label]) => (
    <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>
      {label}
    </Link>
  ));

export function App() {
  const asked = usePath();
  const path = PAGES.some((p) => p.path === asked) ? asked : '/';
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.title = PAGES.find((p) => p.path === path)!.title;
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
  }, [path]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="wrap">
          <Link className="brand" to="/">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="9" r="8" fill="#ffd21f" />
              <path d="M10.5 9h3v12h-3zM0 20h24v3H0z" />
            </svg>
            Noon
          </Link>
          <nav aria-label="Main">
            <Links path={path} />
          </nav>
          <Link className="btn ink" to="/try">
            Try it
          </Link>
          <button type="button" className="menu-button" popoverTarget="menu">
            Menu
          </button>
          <div id="menu" popover="auto" ref={menu}>
            <nav aria-label="Menu">
              <Links path={path} />
            </nav>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className={path === '/' ? 'home' : 'wrap'}>
        {page(path)}
      </main>
      <footer>
        <div className="wrap">
          <p className="close">See you at noon.</p>
          <nav aria-label="Footer">
            <div>
              <h2>Learn</h2>
              <Link to="/how-it-works">How it works</Link>
              <Link to="/cost">What selling costs</Link>
              <Link to="/replay">A round, replayed</Link>
            </div>
            <div>
              <h2>Use</h2>
              <Link to="/try">Try it</Link>
              <Link to="/trade">Trade</Link>
              <Link to="/agent">Agent</Link>
            </div>
            <div>
              <h2>Check</h2>
              <Link to="/rounds">Rounds</Link>
              <a href="https://github.com/passionate-dev7/noon" target="_blank" rel="noreferrer">
                Source
              </a>
              {DEPLOYMENT && <ContractLink id={DEPLOYMENT.daily}>Auction contract</ContractLink>}
            </div>
          </nav>
          <p className="fine">
            Open orders are public, sealed ones until they are revealed. Everyone sees the leftover size before the price is set. A limit
            protects you from a bad price, not from being seen. Auctions run on testnet. Mainnet figures are read only.
          </p>
        </div>
      </footer>
    </>
  );
}
