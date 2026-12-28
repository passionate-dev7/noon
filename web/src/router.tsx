import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
/** An in-app path with the folder the site is served from. */
export const href = (path: string) => BASE + path;

const read = () => location.pathname.slice(BASE.length).replace(/\/+$/, '') || '/';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);

export const usePath = () =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);

export function navigate(path: string) {
  const go = () => {
    history.pushState(null, '', href(path));
    flushSync(notify);
    window.scrollTo(0, 0);
    document.querySelector('main')?.focus({ preventScroll: true });
  };
  if (document.startViewTransition) document.startViewTransition(go);
  else go();
}

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={href(to)} onClick={click} />;
}

/** Links shared before the pages had their own addresses: #/try is now /try. */
export function followOldLinks(renamed: Record<string, string> = {}) {
  if (!location.hash.startsWith('#/')) return;
  const old = location.hash.slice(1);
  history.replaceState(null, '', href(renamed[old] ?? old));
}
