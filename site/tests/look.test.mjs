// The site's look holds on every page: one red with white and neutrals, the theme's stray green
// overridden, and the three faces served from the site itself.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, builtFiles, read, requireBuild } from './build.mjs';

before(requireBuild);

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

