// The eight pages exist at their routes, each with one h1 and its own title.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, read, requireBuild } from './build.mjs';

const pages = [
  { file: 'index.html', heading: 'Start here' },
  { file: 'new.html', heading: 'Start a new repository' },
  { file: 'preflight.html', heading: 'Preflight your repository' },
  { file: 'briefing.html', heading: 'Brief your agent' },
  { file: 'cross-check.html', heading: 'Cross-check every change' },
  { file: 'go-no-go.html', heading: 'Get a go or no-go on a risky change' },
  { file: 'sops.html', heading: 'Write a routine job down as an SOP' },
  { file: 'minimum.html', heading: 'Is your project on AI Coder?' },
];

before(requireBuild);

const text = (html) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

for (const page of pages) {
  test(`${page.file} has one h1, "${page.heading}", and its own title`, () => {
    const path = join(build, page.file);
    assert.ok(existsSync(path), `${page.file} is missing from the build`);
    const html = read(path);
    const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
    assert.deepEqual(headings, [page.heading]);
    // The page's own title, in its head: a picture in the page may carry a title of its own.
    const head = /<head\b[^>]*>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
    const titles = [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/g)].map((m) => text(m[1]));
    assert.equal(titles.length, 1, `${page.file} has ${titles.length} <title> elements`);
    assert.ok(titles[0].startsWith(page.heading), `${page.file}'s title "${titles[0]}" does not name the page`);
  });
}

test('each page names its own address on the live host as its canonical link', () => {
  // The host is https://aicoder.agilopshub.com (D451). A search engine or a shared link reads this address.
  for (const [file, path] of [['index.html', '/'], ['new.html', '/new'], ['preflight.html', '/preflight'], ['briefing.html', '/briefing'], ['cross-check.html', '/cross-check'], ['go-no-go.html', '/go-no-go'], ['sops.html', '/sops'], ['minimum.html', '/minimum']]) {
    const links = [...read(join(build, file)).matchAll(/<link\b[^>]*rel="canonical"[^>]*>/g)].map((m) => /href="([^"]*)"/.exec(m[0])?.[1]);
    assert.deepEqual(links, [`https://aicoder.agilopshub.com${path}`], file);
  }
});

test('the page for an address the site does not have keeps the look and links to every page', () => {
  const html = read(join(build, '404.html'));
  const main = /<main\b[^>]*class="[^"]*\blost\b[^"]*"[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1];
  assert.ok(main, '404.html does not use the site\'s own "lost" page');
  assert.deepEqual([...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1])), ['There is no page here']);
  assert.deepEqual([...main.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]), ['/', '/new', '/preflight', '/briefing', '/cross-check', '/go-no-go', '/sops', '/minimum']);
  assert.doesNotMatch(main, /class="stairs"/);
});

test('each page has a different title', () => {
  const titles = pages.map((p) => /<title\b[^>]*>([\s\S]*?)<\/title>/.exec(read(join(build, p.file)))?.[1]);
  assert.equal(new Set(titles).size, pages.length, `titles repeat: ${titles.join(' / ')}`);
});

// The way on: Start here leads to Preflight, the path most readers take. The page for a new
// repository is a side path: it goes back to Start here and on to Preflight.
const onward = (file) => {
  const nav = /<nav\b[^>]*class="[^"]*\bonward\b[^"]*"[^>]*>([\s\S]*?)<\/nav>/.exec(read(join(build, file)))?.[1] ?? '';
  return Object.fromEntries([...nav.matchAll(/<a\b[^>]*class="onward-(back|next)"[^>]*href="([^"]*)"|<a\b[^>]*href="([^"]*)"[^>]*class="onward-(back|next)"/g)].map((m) => [m[1] ?? m[4], m[2] ?? m[3]]));
};

test('Start here leads on to Preflight; the new-repository page goes back to Start here and on to Preflight', () => {
  assert.deepEqual(onward('index.html'), { next: '/preflight' });
  assert.deepEqual(onward('new.html'), { back: '/', next: '/preflight' });
  assert.deepEqual(onward('preflight.html'), { back: '/', next: '/briefing' });
});

test('the stops follow one another: Briefing, then Cross-Check, then Go/No-Go, then SOPs', () => {
  assert.deepEqual(onward('briefing.html'), { back: '/preflight', next: '/cross-check' });
  assert.deepEqual(onward('cross-check.html'), { back: '/briefing', next: '/go-no-go' });
  assert.deepEqual(onward('go-no-go.html'), { back: '/cross-check', next: '/sops' });
});

test('the minimum page is a side path after the last stage: it goes back to SOPs, and no stage leads on to it', () => {
  assert.deepEqual(onward('minimum.html'), { back: '/sops' });
  assert.deepEqual(onward('sops.html').next, undefined);
});

test('the new-repository page\'s two tables keep their headers and roles, which a phone layout would otherwise drop', () => {
  const html = read(join(build, 'new.html'));
  const tables = [...html.matchAll(/<table\b[^>]*class="[^"]*\b(init-files|day-zero)\b[^"]*"[^>]*>([\s\S]*?)<\/table>/g)];
  assert.deepEqual(tables.map((m) => m[1]).sort(), ['day-zero', 'init-files']);
  for (const [whole, name, body] of tables) {
    assert.match(whole, /role="table"/, name);
    assert.match(body, /<thead role="rowgroup">/, name);
    assert.match(body, /role="columnheader"/, name);
    assert.match(body, /role="cell"/, name);
  }
});

test('on a phone the two tables\' headers are hidden only from sight, never with display: none', () => {
  const css = read(join(build, '..', 'src/css/custom.css'));
  const rules = [...css.matchAll(/([^{}]*\b(?:init-files|day-zero)\b[^{}]*thead[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length > 0, 'no rule for the tables\' headers');
  for (const [, selector, body] of rules) assert.doesNotMatch(body, /display:\s*none/, selector.trim());
});
