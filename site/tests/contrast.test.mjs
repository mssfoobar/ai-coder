// Every pair of text and ground the site uses passes WCAG AA, in light and in dark. The values are
// read from src/css/custom.css, so a changed token is checked again without anyone recomputing it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { site } from './build.mjs';

const css = readFileSync(join(site, 'src/css/custom.css'), 'utf8');
const config = readFileSync(join(site, 'docusaurus.config.ts'), 'utf8');

/** The custom properties a rule sets, by name. */
const block = (selector) => {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no "${selector} {" in custom.css`);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const light = block(':root');
const themes = { light, dark: { ...light, ...block("html[data-theme='dark']") } };

const colour = (tokens, name) => {
  let value = tokens[name];
  for (let i = 0; value && i < 5 && value.startsWith('var('); i += 1) value = tokens[/var\((--[\w-]+)\)/.exec(value)[1]];
  assert.match(value ?? '', /^#[0-9a-f]{6}$/i, `${name} does not resolve to a colour`);
  return value;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Text: 4.5:1. Each line is a colour of text and every ground it is set on.
const text = [
  ['--ink', ['--paper', '--panel', '--tint', '--selection']],
  ['--ink-2', ['--paper', '--panel', '--tint']],
  ['--red-ink', ['--paper', '--panel', '--tint']],
  ['--on-red', ['--red']],              // the button, a step's number, a mark
  ['--paper', ['--ink']],               // the button under the pointer
  ['--on-code', ['--code-bg']],
  ['--code-2', ['--code-bg']],
  ['--code-string', ['--code-bg']],
];
// Marks and outlines a reader needs to see: 3:1.
const marks = [
  ['--red', ['--paper', '--panel']],    // a built step, the tread, the underline of a link (light)
  ['--red-ink', ['--paper', '--panel']], // the outline of a step that is not built, the underline (dark)
  ['--focus', ['--paper', '--panel', '--tint']],
  ['--edge', ['--paper']],              // the outline of a "not built yet" note and of a tag
  ['--ink', ['--paper']],               // the ground line, the dot
  ['--code-string', ['--code-bg']],     // the focus ring inside a code panel, drawn on the panel
];

for (const [theme, tokens] of Object.entries(themes)) {
  for (const [pairs, least, kind] of [[text, 4.5, 'text'], [marks, 3, 'mark']]) {
    for (const [fg, grounds] of pairs) {
      for (const bg of grounds) {
        test(`${theme}: ${kind} ${fg} on ${bg} is at least ${least}:1`, () => {
          const ratio = contrast(colour(tokens, fg), colour(tokens, bg));
          assert.ok(ratio >= least, `${fg} on ${bg} is ${ratio.toFixed(2)}:1 in ${theme}`);
        });
      }
    }
  }
}

test('code colours in the Prism theme are the tokens, and each passes on the code panel', () => {
  const theme = /const codePanel[\s\S]*?\n};/.exec(config)?.[0] ?? '';
  const ground = /backgroundColor: '(#[0-9a-f]{6})'/i.exec(theme)?.[1];
  assert.equal(ground, colour(light, '--code-bg'), 'the code panel');
  const colours = [...theme.matchAll(/\bcolor: '(#[0-9a-fA-F]{6})'/g)].map((m) => m[1]);
  assert.ok(colours.length >= 4, 'the Prism theme sets its colours');
  for (const name of ['--on-code', '--code-2', '--code-string']) assert.ok(colours.includes(colour(light, name)), `${name} is in the Prism theme`);
  for (const c of colours) assert.ok(contrast(c, ground) >= 4.5, `${c} on the code panel is ${contrast(c, ground).toFixed(2)}:1`);
});

test('the focus ring of the code in a code panel is drawn inside the panel', () => {
  // The ring's colour is chosen for the dark panel (the pair is in the list above). Outside the
  // panel's edge it would sit on the page, where that colour is 2.0:1 in the light theme.
  const rule = /\.theme-code-block pre:focus-visible\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const offset = /outline-offset:\s*(-?[\d.]+)px/.exec(rule)?.[1];
  const width = /:focus-visible\s*\{\s*outline:\s*([\d.]+)px/.exec(css)?.[1];
  assert.ok(offset && width, 'the ring\'s width and the code\'s outline-offset are set in px');
  assert.ok(Number(offset) <= -Number(width), `outline-offset ${offset}px leaves part of a ${width}px ring outside the panel`);
});

test('the check can fail: mid-grey on white is below 4.5:1, and black on white is 21:1', () => {
  assert.ok(contrast('#888888', '#ffffff') < 4.5);
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
});
