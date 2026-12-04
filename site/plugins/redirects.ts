// After the build, writes a small page at each old address (src/data/redirects.ts) that sends the
// reader to the new one. The host serves static files from S3 behind CloudFront, so a redirect has to
// be a page. Each page has a canonical link, a refresh, a link for a reader with scripts off, and a
// script that keeps the query string and the fragment, and sends a fragment whose section moved to
// the page it moved to. The script is a file on the site, not inline, because the host's content
// policy allows files from the site's own address. Built-in modules only.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LoadContext, Plugin } from '@docusaurus/types';
import { redirects, type Redirect } from '../src/data/redirects';
import { pages } from '../src/data/stages';

/** The script's path on the site. */
export const scriptPath = '/redirect.js';

// Reads its target from its own data attributes, so every old page shares one file.
export const script = `// Sends the reader on from an old address, keeping the query string and the fragment.
(function () {
  var self = document.currentScript;
  var to = self.getAttribute('data-to');
  var moved = (self.getAttribute('data-moved') || '').split(' ');
  var id = location.hash.slice(1);
  // A fragment that is not a valid escape, such as "#100%", is kept as it is.
  try { id = decodeURIComponent(id); } catch (e) {}
  if (id && moved.indexOf(id) >= 0) to = self.getAttribute('data-moved-to');
  location.replace(to + location.search + location.hash);
})();
`;

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The page written at an old address. `names` gives the new pages' titles. */
export function redirectPage(redirect: Redirect, url: string, names: Record<string, string>): string {
  const { to, moved } = redirect;
  const name = (path: string) => escape(names[path] ?? path);
  const data = moved ? ` data-moved="${escape(moved.ids.join(' '))}" data-moved-to="${escape(moved.to)}"` : '';
  const also = moved
    ? `\n<p>Part of it is now on its own page: <a href="${escape(moved.to)}">${name(moved.to)}</a>.</p>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>This page has moved: ${name(to)}</title>
<script src="${scriptPath}" data-to="${escape(to)}"${data}></script>
<meta http-equiv="refresh" content="0; url=${escape(to)}">
<link rel="canonical" href="${escape(url + to)}">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body>
<p>This page has moved to <a href="${escape(to)}">${name(to)}</a>.</p>${also}
</body>
</html>
`;
}

export default function redirectPages(context: LoadContext): Plugin {
  return {
    name: 'redirect-pages',
    async postBuild({ outDir, routesPaths }) {
      const url = context.siteConfig.url.replace(/\/$/, '');
      const names: Record<string, string> = Object.fromEntries(pages.map((p) => [p.path, p.name]));
      for (const redirect of redirects) {
        for (const path of [redirect.to, redirect.moved?.to].filter((p): p is string => Boolean(p))) {
          if (!routesPaths.includes(path)) throw new Error(`redirect-pages: ${redirect.from} goes to ${path}, which the site does not have`);
        }
        if (routesPaths.includes(redirect.from)) throw new Error(`redirect-pages: ${redirect.from} is a page of the site, not an old address`);
      }
      writeFileSync(join(outDir, scriptPath.slice(1)), script);
      for (const redirect of redirects) {
        writeFileSync(join(outDir, `${redirect.from.slice(1)}.html`), redirectPage(redirect, url, names));
      }
    },
  };
}
