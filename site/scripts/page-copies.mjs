// Writes a copy of each built page without ".html" (preflight.html → preflight) and prints the
// copies' paths, one per line. The site links to /preflight; with only preflight.html in the
// bucket, CloudFront's 403 fallback would answer with index.html instead. The deploy job
// uploads these copies as text/html. index.html (served at /) and 404.html are left alone,
// and so is everything under assets/.
// Usage: node scripts/page-copies.mjs <build folder>
import { copyFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const skip = new Set(['index.html', '404.html']);

export function pageCopies(build) {
  const keys = readdirSync(build, { recursive: true })
    .map((path) => path.split('\\').join('/'))
    .filter((path) => path.endsWith('.html') && !path.startsWith('assets/') && !skip.has(basename(path)))
    .map((path) => path.slice(0, -'.html'.length))
    .sort();
  for (const key of keys) copyFileSync(join(build, `${key}.html`), join(build, key));
  return keys;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const build = process.argv[2];
  if (!build) throw new Error('usage: node scripts/page-copies.mjs <build folder>');
  const keys = pageCopies(build);
  if (keys.length === 0) throw new Error(`no pages to copy in ${build}`);
  process.stdout.write(keys.map((key) => `${key}\n`).join(''));
}
