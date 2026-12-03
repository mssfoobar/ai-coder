// The method is drawn the same way on every page: the stairs on the home page, the rail and the
// strip on a content page. State is a mark and a word, never colour alone.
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
  assert.deepEqual(states, ['agent-readiness', 'agent-context', 'verify-changes', 'specify-changes', 'share-skills'].map(word));
});

test('under each one the home map says what you do and what the kit gives, in whole sentences', () => {
  const map = between(page('index.html'), '<ol class="map"', 'ol');
  const details = map.split(/<li\b[^>]*>/).slice(1).map((stop) => [...stop.matchAll(/<p( class="step-kit")?>([\s\S]*?)<\/p>/g)].map((m) => [Boolean(m[1]), text(m[2])]));
  assert.equal(details.length, 5);
  for (const paragraphs of details) {
    assert.deepEqual(paragraphs.map(([kit]) => kit), [false, true], 'one paragraph on what you do, then one on the kit');
    for (const [, words] of paragraphs) assert.match(words, /^[A-Z].{40,}\.$/, `"${words}" is not a sentence`);
  }
  // The kit's own name for a part is set as code, after words that say what the part is.
  const named = [...map.matchAll(/<p class="step-kit">([\s\S]*?)<\/p>/g)].map((m) => /<code>([^<]*)<\/code>/.exec(m[1])?.[1]);
  assert.deepEqual(named, ['agent-readiness', 'agent-context', 'verify-changes', 'specify-changes', 'share-skills']);
});

test('the assessment is the mark on the ground and every stage, all four being built, a solid step', () => {
  const map = between(page('index.html'), '<ol class="map"', 'ol');
  const marks = [...map.matchAll(/class="mark (mark--[a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(marks, ['mark--datum', 'mark--solid', 'mark--solid', 'mark--solid', 'mark--solid']);
});

test('the key under the stairs explains the dashed mark only while a stage carries it', () => {
  const html = page('index.html');
  const key = between(html, '<ul class="map-key"', 'ul');
  const dashedSteps = (between(html, '<ol class="map"', 'ol').match(/mark--open/g) ?? []).length;
  assert.equal(key.includes('key--open'), dashedSteps > 0);
  assert.match(key, /key--datum/);
  assert.match(key, /key--solid/);
});

for (const [file, here] of [['assess.html', 'Assess'], ['set-up.html', 'Set up'], ['specify.html', 'Specify'], ['share.html', 'Share']]) {
  test(`${file}: the rail and the strip name the assessment and every stage, with "You are here" on ${here}`, () => {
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
    // Only the rail's and the strip's own links: the header's link is marked current too.
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const current = [...between(html, open, tag).matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => text(m[1]));
      assert.deepEqual(current.map((c) => c.replace(/^Stage \d: /, '')), [here], `${open}: the current link`);
    }
    assert.match(text(between(html, '<nav class="rail"', 'nav')), new RegExp(`${here} You are here`));
  });
}

test('the rail and the strip draw the stairs with one dot, on the step the reader is on', () => {
  for (const [file, here] of [['assess.html', 'stop--assess'], ['set-up.html', 'stop--set-up'], ['specify.html', 'stop--specify'], ['share.html', 'stop--share']]) {
    for (const [open, tag] of [['<nav class="rail"', 'nav'], ['<nav class="strip"', 'nav']]) {
      const stairs = between(between(page(file), open, tag), '<div class="stairs"', 'div');
      const steps = [...stairs.matchAll(/<i class="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(steps.map((c) => /stop--[a-z-]+/.exec(c)?.[0]), ['stop--assess', 'stop--set-up', 'stop--check', 'stop--specify', 'stop--share']);
      assert.deepEqual(steps.filter((c) => c.includes('is-here')).map((c) => /stop--[a-z-]+/.exec(c)?.[0]), [here], `${file} ${open}`);
    }
  }
});

test('a page that is a stop opens with that stop\'s mark, and the home page with none', () => {
  const marks = (file) => [...page(file).matchAll(/<div class="page-mark"><span class="mark (mark--[a-z]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`.trim());
  assert.deepEqual(marks('assess.html'), ['mark--datum']);
  assert.deepEqual(marks('set-up.html'), ['mark--solid 1']);
  assert.deepEqual(marks('specify.html'), ['mark--solid 3']);
  assert.deepEqual(marks('share.html'), ['mark--solid 4']);
  assert.deepEqual(marks('index.html'), []);
});

test('the colours are red, white and neutrals: nothing else (Dois, 26 Nov 2026)', () => {
  // A colour passes when it is close to grey, or when its hue is red.
  const offPalette = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma <= 0.06) return false;
    const hue = (60 * (max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) + 360) % 360;
    return !(hue >= 350 || hue <= 14);
  };
  const sources = ['src/css/custom.css', 'docusaurus.config.ts', 'static/img/stairs.svg'].map((f) => join(build, '..', f));
  const found = sources.flatMap((f) => (read(f).match(/#[0-9a-f]{6}\b/gi) ?? []).filter(offPalette).map((hex) => `${hex} in ${f.split('/site/')[1]}`));
  assert.deepEqual(found, []);
});

test('the tick shown after a code block is copied takes the palette, not the theme\'s green', () => {
  // Docusaurus colours that tick #00d600 in its own stylesheet. The colour test above reads only
  // the site's own sources, so this stray is checked where it lands, in the built stylesheet: the
  // site's rule for the tick must outrank the theme's (more classes in its selector, so it wins
  // wherever the bundler puts it).
  const css = builtFiles('.css').map(read).join('\n');
  const rules = [...css.matchAll(/([^{}]*copyButtonSuccessIcon[^{}]*)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  const classes = (selector) => (selector.match(/[.[]/g) ?? []).length;
  const green = rules.filter((r) => /color:\s*#00d600/i.test(r.body));
  const own = rules.filter((r) => /color:\s*var\(--on-code\)/.test(r.body));
  assert.equal(own.length, 1, 'the site sets the tick\'s colour once');
  assert.ok(green.length >= 1, 'the theme no longer sets a green tick: drop this test and the override');
  for (const g of green) {
    assert.ok(classes(own[0].selector) > classes(g.selector), `"${own[0].selector}" does not outrank "${g.selector}"`);
  }
});

test('the three font families are served from the site itself', () => {
  const faces = builtFiles('.css').flatMap((f) => read(f).match(/@font-face\s*{[^}]*}/g) ?? []);
  for (const family of ['Archivo Variable', 'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Mono Variable']) {
    const own = faces.filter((face) => face.includes(family));
    assert.ok(own.length > 0, `no @font-face for ${family}`);
    // The bundler inlines the smallest subsets as data: URLs; the host's policy allows those for fonts.
    for (const face of own) assert.match(face, /src:\s*url\(["']?(\/assets\/fonts\/|data:font\/)/, `${family} is not loaded from the site`);
  }
});

test('the pages in the way on are the sidebar\'s pages, in the same order', async () => {
  // The rail and the back and next links take their order from src/data/stages.ts; Docusaurus takes
  // the order of its own pages from sidebars.ts. They must agree. (Node 22.18+ strips the types from
  // sidebars.ts on import.)
  const { default: sidebars } = await import(join(build, '..', 'sidebars.ts'));
  const slugs = { index: '/', new: '/new', assess: '/assess', 'set-up': '/set-up', specify: '/specify', share: '/share', minimum: '/minimum' };
  const stages = read(join(build, '..', 'src/data/stages.ts'));
  const block = /export const pages = \[([\s\S]*?)\] as const;/.exec(stages)?.[1] ?? '';
  const paths = [...block.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(paths, sidebars.site.map((id) => slugs[id] ?? `unknown doc ${id}`));
});
