// The line is the same on every page: the map on the home page, the rail and the strip on a
// content page. State is a mark and a word, never colour alone (the design record's rules).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { build, builtFiles, read, requireBuild } from './build.mjs';

before(requireBuild);

// Visible words only: drop React's text separators and the marks (hidden from screen readers).
const text = (html) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<span [^>]*aria-hidden="true"[^>]*>[^<]*<\/span>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ :/g, ':')
    .trim();
const page = (file) => read(join(build, file));
const between = (html, open, tag) => {
  const start = html.indexOf(open);
  assert.ok(start >= 0, `no ${open}`);
  return html.slice(start, html.indexOf(`</${tag}>`, start));
};

const order = ['Assess', 'Stage 1: Set up', 'Stage 2: Check', 'Stage 3: Specify', 'Stage 4: Share'];

test('the home map names the assessment and the four stages, in order, each with its state in words', () => {
  const map = between(page('index.html'), '<ol class="map"', 'ol');
  const stops = map.split(/<li\b[^>]*>/).slice(1).map(text);
  assert.equal(stops.length, 5);
  stops.forEach((stop, i) => assert.ok(stop.startsWith(order[i]), `stop ${i} reads "${stop.slice(0, 40)}"`));
  // A built stage's state follows its skill's status in SKILL.md (read by kit-facts).
  const facts = JSON.parse(readFileSync(join(build, '..', 'src/data/kit-facts.json'), 'utf8'));
  const word = (skill) => (facts.skills[skill].status === 'beta' ? 'Ready, in beta' : 'Ready');
  const states = stops.map((s) => /Ready, in beta|Ready|Not built yet/.exec(s)?.[0]);
  assert.deepEqual(states, [word('agent-readiness'), word('agent-context'), word('verify-changes'), 'Not built yet', 'Not built yet']);
});

test('a stop that is not built is drawn as a ring, and a ready stage as a solid stop', () => {
  const map = between(page('index.html'), '<ol class="map"', 'ol');
  const marks = [...map.matchAll(/class="mark (mark--[a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(marks, ['mark--diamond', 'mark--solid', 'mark--solid', 'mark--ring', 'mark--ring']);
});

for (const [file, here] of [['assess.html', 'Assess'], ['set-up.html', 'Set up']]) {
  test(`${file}: the rail and the strip carry the whole line, with "You are here" on ${here}`, () => {
    const html = page(file);
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const words = text(between(html, open, tag));
      let at = 0;
      for (const name of ['Assess', 'Set up', 'Check', 'Specify', 'Share']) {
        const found = words.indexOf(name, at);
        assert.ok(found >= at, `${open}: "${name}" missing or out of order`);
        at = found;
      }
    }
    // Only the rail's and the strip's own links: the band's link is marked current too.
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const current = [...between(html, open, tag).matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => text(m[1]));
      assert.deepEqual(current.map((c) => c.replace(/^Stage \d: /, '')), [here], `${open}: the current link`);
    }
    assert.match(text(between(html, '<nav class="rail"', 'nav')), new RegExp(`${here} You are here`));
  });
}

test('the yellow of the first mock is gone (D453: ST Engineering colours, no yellow)', () => {
  const found = [...builtFiles('.css'), ...builtFiles('.js')].filter((f) => /#ffc60a|#a87b00/i.test(read(f)));
  assert.deepEqual(found, []);
});

test('the three font families are served from the site itself', () => {
  const faces = builtFiles('.css').flatMap((f) => read(f).match(/@font-face\s*{[^}]*}/g) ?? []);
  for (const family of ['Overpass Variable', 'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Mono Variable']) {
    const own = faces.filter((face) => face.includes(family));
    assert.ok(own.length > 0, `no @font-face for ${family}`);
    // The bundler inlines the smallest subsets as data: URLs; the host's policy allows those for fonts.
    for (const face of own) assert.match(face, /src:\s*url\(["']?(\/assets\/fonts\/|data:font\/)/, `${family} is not loaded from the site`);
  }
});

test('the line\'s pages are the sidebar\'s pages, in the same order', async () => {
  // The rail and the foot line take their order from src/data/stages.ts; the phone menu from
  // sidebars.ts. They must agree. (Node 22.18+ strips the types from sidebars.ts on import.)
  const { default: sidebars } = await import(join(build, '..', 'sidebars.ts'));
  const slugs = { index: '/', assess: '/assess', 'set-up': '/set-up' };
  const stages = read(join(build, '..', 'src/data/stages.ts'));
  const block = /export const pages = \[([\s\S]*?)\] as const;/.exec(stages)?.[1] ?? '';
  const paths = [...block.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(paths, sidebars.site.map((id) => slugs[id] ?? `unknown doc ${id}`));
});
