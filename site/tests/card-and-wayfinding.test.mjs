// The method is shown the same way on every page: one checklist card on the home page, with the
// five columns of detail under it, and the rail and the strip on a content page. State is a mark
// and a word, never colour alone.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { build, read, requireBuild } from './build.mjs';

before(requireBuild);

// Visible words only: drop React's text separators and the marks (hidden from screen readers).
const text = (html) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<span [^>]*aria-hidden="true"[^>]*>[^<]*<\/span>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/ :/g, ':')
    .trim();
const page = (file) => read(join(build, file));
const between = (html, open, tag) => {
  const start = html.indexOf(open);
  assert.ok(start >= 0, `no ${open}`);
  return html.slice(start, html.indexOf(`</${tag}>`, start));
};
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

const names = ['Preflight', 'Briefing', 'Cross-Check', 'Go/No-Go', 'SOPs'];
const order = ['Preflight', 'Stage 1: Briefing', 'Stage 2: Cross-Check', 'Stage 3: Go/No-Go', 'Stage 4: SOPs'];
const stopIds = ['preflight', 'briefing', 'cross-check', 'go-no-go', 'sops'];
const skills = ['agent-readiness', 'agent-context', 'verify-changes', 'specify-changes', 'share-skills'];
// Each stage page, its file in the build, and the name the rail and the strip mark as "here".
const stagePages = [
  ['preflight.html', 'Preflight'],
  ['briefing.html', 'Briefing'],
  ['cross-check.html', 'Cross-Check'],
  ['go-no-go.html', 'Go/No-Go'],
  ['sops.html', 'SOPs'],
];

// ---------- The card ----------

const card = () => between(page('index.html'), '<div class="checklist-card"', 'ol');

test('the card has an ink title band, "Before an agent works here"', () => {
  assert.match(card(), /<p class="checklist-title">Before an agent works here<\/p>/);
});

test('the card lists the five stops in order, each with what is checked and the state it has to reach', () => {
  const rows = card().split(/<li\b[^>]*>/).slice(1);
  const lines = rows.map((row) => ({
    name: text(/<a class="checklist-name"[^>]*>([\s\S]*?)<\/a>/.exec(row)?.[1] ?? ''),
    checked: text(/<span class="checklist-line"><span>([\s\S]*?)<\/span>/.exec(row)?.[1] ?? ''),
    state: text(/<strong>([\s\S]*?)<\/strong>/.exec(row)?.[1] ?? ''),
  }));
  assert.deepEqual(lines, [
    { name: 'Preflight', checked: 'Repository', state: 'Read, nothing changed' },
    { name: 'Stage 1: Briefing', checked: 'How your team works', state: 'Written down' },
    { name: 'Stage 2: Cross-Check', checked: 'Every change', state: 'Read by someone else' },
    { name: 'Stage 3: Go/No-Go', checked: 'A risky change', state: 'Agreed before code' },
    { name: 'Stage 4: SOPs', checked: 'A job you repeat', state: 'Written once' },
  ]);
});

test('each name on the card links to its stop\'s section on the home page', () => {
  const html = page('index.html');
  const links = [...card().matchAll(/<a class="checklist-name" href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(links, stopIds.map((id) => `#${id}`));
  const found = ids(html);
  for (const link of links) assert.ok(found.has(link.slice(1)), `nothing on the home page has the id ${link.slice(1)}`);
});

test('the card keeps the marks: the assessment\'s triangle, then a solid square for each stage', () => {
  const marks = [...card().matchAll(/class="mark (mark--[a-z]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`.trim());
  assert.deepEqual(marks, ['mark--datum', 'mark--solid 1', 'mark--solid 2', 'mark--solid 3', 'mark--solid 4']);
});

test('beside the opening, the idea: a heading with the id "method" and the sentence that reads the card', () => {
  const html = page('index.html');
  assert.match(html, /<h2 id="method">The whole method fits on one card<\/h2>/);
  const idea = text(between(html, '<h2 id="method">', 'p'));
  assert.ok(
    idea.endsWith(
      "Flight crews read a short checklist before every flight, however experienced they are. This one is for a repository where a coding agent works. Each line names something to have in place there, and what the line has to read.",
    ),
    idea,
  );
});

test('the home page draws no stairs', () => {
  for (const file of ['index.html', 'briefing.html', '404.html']) assert.doesNotMatch(page(file), /class="stairs"|climb-index/, file);
});

test('the old anchors on the home page still lead to their stop', () => {
  // Links shared before the rename point at #assess, #set-up, #check, #specify and #share.
  const html = page('index.html');
  const found = ids(html);
  const formerly = { assess: 'preflight', 'set-up': 'briefing', check: 'cross-check', specify: 'go-no-go', share: 'sops' };
  for (const [old, now] of Object.entries(formerly)) {
    assert.ok(found.has(old), `nothing on the home page has the id ${old}`);
    // The old id sits inside the stop it named.
    const stop = between(html, `<li id="${now}"`, 'li');
    assert.match(stop, new RegExp(`\\sid="${old}"`), `#${old} is not inside the ${now} stop`);
  }
});

// ---------- The details under the card ----------

const details = () => between(page('index.html'), '<ol class="map"', 'ol');

test('under the card, the five details name each stop, in order, each with its state in words', () => {
  const stops = details().split(/<li\b[^>]*>/).slice(1).map(text);
  assert.equal(stops.length, 5);
  stops.forEach((stop, i) => assert.ok(stop.startsWith(names[i]), `stop ${i} reads "${stop.slice(0, 40)}"`));
  // A stage's state follows its skill's status in SKILL.md (read by kit-facts).
  const facts = JSON.parse(readFileSync(join(build, '..', 'src/data/kit-facts.json'), 'utf8'));
  const word = (skill) => (facts.skills[skill].status === 'beta' ? 'Ready, in beta' : 'Ready');
  const states = stops.map((s) => /Ready, in beta|Ready|Not built yet/i.exec(s)?.[0]);
  assert.deepEqual(states.map((s) => s[0].toUpperCase() + s.slice(1)), skills.map(word));
});

test('under each one the details say what you do and what the kit gives, in whole sentences, and link to its page', () => {
  const map = details();
  const parts = map.split(/<li\b[^>]*>/).slice(1).map((stop) => [...stop.matchAll(/<p( class="step-kit")?>([\s\S]*?)<\/p>/g)].map((m) => [Boolean(m[1]), text(m[2])]));
  assert.equal(parts.length, 5);
  for (const paragraphs of parts) {
    assert.deepEqual(paragraphs.map(([kit]) => kit), [false, true], 'one paragraph on what you do, then one on the kit');
    for (const [, words] of paragraphs) assert.match(words, /^[A-Z].{40,}\.$/, `"${words}" is not a sentence`);
  }
  // The kit's own name for a part is set as code, after words that say what the part is.
  const named = [...map.matchAll(/<p class="step-kit">([\s\S]*?)<\/p>/g)].map((m) => /<code>([^<]*)<\/code>/.exec(m[1])?.[1]);
  assert.deepEqual(named, skills);
  const links = [...map.matchAll(/<p class="step-link"><a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ['/preflight', '/briefing', '/cross-check', '/go-no-go', '/sops']);
});

test('the key explains the dashed mark only while a stage carries it', () => {
  const html = page('index.html');
  const dashed = (between(html, '<ol class="map"', 'ol').match(/mark--open/g) ?? []).length;
  assert.equal(html.includes('class="map-key"'), dashed > 0);
});

// ---------- The rail and the strip ----------

for (const [file, here] of stagePages) {
  test(`${file}: the rail and the strip name the assessment and every stage, with "You are here" on ${here}`, () => {
    const html = page(file);
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const words = text(between(html, open, tag));
      let at = 0;
      for (const name of names) {
        const found = words.indexOf(name, at);
        assert.ok(found >= at, `${open}: "${name}" missing or out of order`);
        at = found;
      }
    }
    // Only the rail's and the strip's own links: the header's link is marked current too.
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const current = [...between(html, open, tag).matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => text(m[1]));
      assert.deepEqual(current.map((c) => c.replace(/^Stage \d: /, '')), [here], `${open}: the current link`);
    }
    assert.ok(text(between(html, '<nav class="rail"', 'nav')).includes(`${here} You are here`));
  });
}

test('the rail and the strip link every stop to its own page', () => {
  for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
    const links = [...between(page('briefing.html'), open, tag).matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]).filter((href) => href !== '/' && href !== '/new' && !href.startsWith('http'));
    assert.deepEqual(links, ['/preflight', '/briefing', '/cross-check', '/go-no-go', '/sops'], open);
  }
});

test('a page that is a stop opens with that stop\'s mark, and the home page with none', () => {
  const marks = (file) => [...page(file).matchAll(/<div class="page-mark"><span class="mark (mark--[a-z]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`.trim());
  assert.deepEqual(marks('preflight.html'), ['mark--datum']);
  assert.deepEqual(marks('briefing.html'), ['mark--solid 1']);
  assert.deepEqual(marks('cross-check.html'), ['mark--solid 2']);
  assert.deepEqual(marks('go-no-go.html'), ['mark--solid 3']);
  assert.deepEqual(marks('sops.html'), ['mark--solid 4']);
  assert.deepEqual(marks('index.html'), []);
});

test('the header names the six pages in order: Start here and the five stops', () => {
  const links = [...page('index.html').matchAll(/<a [^>]*class="navbar__item navbar__link[^"]*"[^>]*href="(\/[^"]*)"[^>]*>([^<]*)</g)].map((m) => `${m[2]} ${m[1]}`);
  assert.deepEqual(links, ['Start here /', 'Preflight /preflight', 'Briefing /briefing', 'Cross-Check /cross-check', 'Go/No-Go /go-no-go', 'SOPs /sops']);
  // docusaurus.config.ts types the header's names again, because it cannot import the data file.
  // They must be the names and addresses src/data/stages.ts gives the stops.
  const stages = read(join(build, '..', 'src/data/stages.ts'));
  const block = /export const stops: Stop\[\] = \[([\s\S]*?)\n\];/.exec(stages)?.[1] ?? '';
  const named = [...block.matchAll(/\n    name: '([^']+)',[\s\S]*?\n    href: '([^']+)',/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(links.slice(1), named);
});

test('the pages in the way on are the sidebar\'s pages, in the same order', async () => {
  // The rail and the back and next links take their order from src/data/stages.ts; Docusaurus takes
  // the order of its own pages from sidebars.ts. They must agree. (Node 22.18+ strips the types from
  // sidebars.ts on import.)
  const { default: sidebars } = await import(join(build, '..', 'sidebars.ts'));
  const slugs = { index: '/', new: '/new', preflight: '/preflight', briefing: '/briefing', 'cross-check': '/cross-check', 'go-no-go': '/go-no-go', sops: '/sops', minimum: '/minimum' };
  const stages = read(join(build, '..', 'src/data/stages.ts'));
  const block = /export const pages = \[([\s\S]*?)\] as const;/.exec(stages)?.[1] ?? '';
  const paths = [...block.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(paths, sidebars.site.map((id) => slugs[id] ?? `unknown doc ${id}`));
});
