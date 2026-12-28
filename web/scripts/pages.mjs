// Gives every page its own file, title and description, so each address opens directly on any static host.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PAGES } from '../src/pages.ts';

const dist = new URL('../dist/', import.meta.url);
const shell = readFileSync(new URL('index.html', dist), 'utf8');
const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
for (const { path, title, description } of PAGES) {
  const html = shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${attr(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, a) => a + attr(description));
  if (!html.includes(attr(title)) || !html.includes(attr(description))) throw new Error(`no title or description written for ${path}`);
  const dir = new URL(`.${path === '/' ? '' : path}/`, dist);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('index.html', dir), html);
}
writeFileSync(new URL('404.html', dist), shell);
console.log(`${PAGES.length} pages`);
