// The pages were renamed (AOH-10738), and a link shared before that must still work. The host serves
// static files, so each old address is a small page that sends the reader on: a canonical link, a
// refresh, a link a reader can follow with scripts off, and a script that keeps the query string and
// the fragment. A fragment whose section moved to another page goes to that page.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { before, test } from 'node:test';
import { build, read, requireBuild, site } from './build.mjs';

// Node 22.18 and later strip the types from a .ts file on import.
const { redirects } = await import(join(site, 'src/data/redirects.ts'));

before(requireBuild);

const host = 'https://aicoder.agilopshub.com';
const file = (path) => join(build, `${path.slice(1)}.html`);
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

test('the list of redirects holds the four old addresses, each to its new page', () => {
  assert.deepEqual(
    redirects.map((r) => [r.from, r.to]),
    [
      ['/assess', '/preflight'],
      ['/set-up', '/briefing'],
      ['/specify', '/go-no-go'],
      ['/share', '/sops'],
    ],
  );
});

test('the section on checking each change, and every heading that went with it, moved from /set-up to /cross-check', () => {
  const setUp = redirects.find((r) => r.from === '/set-up');
  assert.equal(setUp.moved?.to, '/cross-check');
  assert.ok(setUp.moved.ids.includes('check'), '#check is not in the moved list');
  // A heading on the old page that is now on the new page and not on /briefing moved with it.
  const briefing = ids(read(file('/briefing')));
  for (const id of setUp.moved.ids) assert.ok(!briefing.has(id), `#${id} is still on /briefing as well`);
});

for (const redirect of [
  { from: '/assess', to: '/preflight' },
  { from: '/set-up', to: '/briefing' },
  { from: '/specify', to: '/go-no-go' },
  { from: '/share', to: '/sops' },
]) {
  test(`${redirect.from} is a page that sends the reader to ${redirect.to}, which exists`, () => {
    assert.ok(existsSync(file(redirect.from)), `${redirect.from.slice(1)}.html is missing from the build`);
    assert.ok(existsSync(file(redirect.to)), `${redirect.to.slice(1)}.html is missing from the build`);
    const html = read(file(redirect.from));
    const head = /<head\b[^>]*>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
    assert.deepEqual([...head.matchAll(/<link\b[^>]*rel="canonical"[^>]*>/g)].map((m) => /href="([^"]*)"/.exec(m[0])?.[1]), [`${host}${redirect.to}`]);
    assert.match(head, new RegExp(`<meta http-equiv="refresh" content="0; url=${redirect.to}">`));
    assert.match(head, /<meta name="robots" content="noindex">/);
    const body = /<body\b[^>]*>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? '';
    assert.match(body, new RegExp(`<a href="${redirect.to}">`), 'no link a reader can follow with scripts off');
    // The script is a file on the site, which the host's policy allows; it is in the build.
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0][2].trim(), '', 'the script is a file, not inline');
    const src = /src="([^"]*)"/.exec(scripts[0][1])?.[1];
    assert.ok(src?.startsWith('/') && existsSync(join(build, src)), `the script ${src} is not in the build`);
  });
}

/** Runs an old page's script, as a browser would, at an address; returns where it sends the reader. */
function follow(address) {
  const url = new URL(address, host);
  const html = read(file(url.pathname));
  const tag = /<script\b([^>]*)><\/script>/.exec(html)[1];
  const attribute = (name) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
  const code = read(join(build, attribute('src')));
  let went;
  const location = { pathname: url.pathname, search: url.search, hash: url.hash, replace: (to) => (went = to) };
  const currentScript = { getAttribute: (name) => attribute(name) };
  runInNewContext(code, { location, document: { currentScript } });
  return went;
}

test('the script keeps the query string and the fragment', () => {
  assert.equal(follow('/assess'), '/preflight');
  assert.equal(follow('/assess?from=mail#install'), '/preflight?from=mail#install');
  assert.equal(follow('/specify#which'), '/go-no-go#which');
  assert.equal(follow('/share?x=1'), '/sops?x=1');
  assert.equal(follow('/set-up#agents-md'), '/briefing#agents-md');
});

test('a fragment that is not a valid escape still goes on, with the query string and the fragment as they were', () => {
  // decodeURIComponent throws on these; the script must not stop and leave the plain refresh to drop them.
  assert.equal(follow('/set-up?x=1#100%'), '/briefing?x=1#100%');
  assert.equal(follow('/assess#%E0'), '/preflight#%E0');
});

test('a fragment whose section moved lands on the new page, on a heading that exists there', () => {
  const { moved } = redirects.find((r) => r.from === '/set-up');
  const target = ids(read(file(moved.to)));
  for (const id of moved.ids) {
    assert.equal(follow(`/set-up?q=1#${id}`), `${moved.to}?q=1#${id}`);
    assert.ok(target.has(id), `${moved.to} has no element with the id ${id}`);
  }
});

test('every fragment that stays on the renamed page still exists there', () => {
  // The headings of the old pages, as they were before the rename; each must resolve on its new page.
  const kept = {
    '/assess': ['before', 'install', 'run', 'report', 'start-here', 'again', 'reads', 'checks'],
    '/set-up': ['before', 'skills-folder', 'agents-md', 'ask-first', 'in-out', 'where', 'claude-md', 'one-command'],
    '/specify': ['which', 'before', 'set-up', 'change', 'after', 'measured', 'yours'],
    '/share': ['what', 'before', 'ask', 'write', 'cold', 'pack', 'take', 'measured', 'yours'],
  };
  for (const [from, list] of Object.entries(kept)) {
    const { to } = redirects.find((r) => r.from === from);
    const found = ids(read(file(to)));
    for (const id of list) assert.ok(found.has(id), `${from}#${id}: ${to} has no element with the id ${id}`);
  }
});
