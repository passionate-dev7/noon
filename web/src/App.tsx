import { useEffect, useRef, useState } from 'react';
import { Agent } from './pages/Agent.tsx';
import { Today } from './pages/Today.tsx';
import { Try } from './pages/Try.tsx';
import { Trade } from './pages/Trade.tsx';

const ROUTES: { path: string; label: string; page: () => React.JSX.Element }[] = [
  { path: '', label: 'Today', page: Today },
  { path: 'try', label: 'Try it', page: Try },
  { path: 'trade', label: 'Trade', page: Trade },
  { path: 'agent', label: 'Agent', page: Agent },
];

const current = () => location.hash.replace(/^#\/?/, '');

export function App() {
  const [path, setPath] = useState(current);
  const main = useRef<HTMLElement>(null);
  const route = ROUTES.find((r) => r.path === path) ?? ROUTES[0];
  useEffect(() => {
    const on = () => {
      setPath(current());
      window.scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.title = route.path ? `${route.label} · Noon` : 'Noon: one price a day for euros and dollars on Stellar';
  }, [route]);
  const Page = route.page;

  return (
    <>
      <header className="masthead">
        <a className="brand" href="#/">
          Noon
        </a>
        <nav aria-label="Main">
          {ROUTES.map((r) => (
            <a key={r.path} href={`#/${r.path}`} aria-current={r === route ? 'page' : undefined}>
              {r.label}
            </a>
          ))}
        </nav>
        <span className="net">Stellar testnet</span>
      </header>
      <main ref={main} tabIndex={-1}>
        <Page />
      </main>
      <footer>
        <p>
          Open orders are public, sealed ones until they are revealed. Everyone sees the leftover size before the price is set. A limit protects
          you from a bad price, not from being seen.
        </p>
        <p>Auctions run on testnet. Mainnet figures are read only.</p>
      </footer>
    </>
  );
}
