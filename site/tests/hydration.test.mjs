// React rebuilds each page in the browser from the tree that made its HTML, and the two must match.
// A paragraph cannot hold a block element. MDX makes that easy to write by accident: text on its own
// lines inside a JSX <p> becomes a second <p> inside it. The build's HTML minifier then repairs the
// page the way a browser would, by closing the outer <p> early, so the built page no longer matches
// the tree and React reports the recoverable error #418. The repair leaves an empty paragraph
// behind, and that is what this test looks for.
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { builtFiles, read, requireBuild, shown } from './build.mjs';

/** Every empty paragraph in a page, each with the text that follows it. */
export function emptyParagraphs(html) {
  const body = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  return [...body.matchAll(/<p\b[^>]*>\s*<\/p>/gi)].map((m) => {
    const after = body.slice(m.index + m[0].length, m.index + m[0].length + 400).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50);
    return `${m[0]} before "${after}"`;
  });
}

describe('the built site', () => {
  before(requireBuild);

  test('no page holds an empty paragraph, the mark of a block element nested in a paragraph', () => {
    const pages = builtFiles('.html');
    assert.ok(pages.length >= 3, `expected the three pages, found ${pages.length} .html files`);
    const found = pages.flatMap((file) => emptyParagraphs(read(file)).map((what) => `${shown(file)}: ${what}`));
    assert.deepEqual(found, []);
  });
});

// The checker itself, so a page that passes is not passing because the checker is blind.
describe('the checker', () => {
  test('catches what the minifier leaves of a paragraph nested in a paragraph', () => {
    const found = emptyParagraphs('<header><h1>Start here</h1></header><p class="lede"></p><p>AI Coder is a kit.</p><p></p><div>next</div>');
    assert.equal(found.length, 2);
    assert.match(found[0], /<p class="lede"><\/p> before "AI Coder is a kit\./);
  });

  test('allows paragraphs with text, and an empty paragraph named inside a script', () => {
    assert.deepEqual(emptyParagraphs('<div class="lede"><p>AI Coder is a kit.</p></div><p>Open <code>readiness.html</code>.</p><script>const s = "<p></p>";</script>'), []);
  });
});
