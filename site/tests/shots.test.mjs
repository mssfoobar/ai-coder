// The pictures of real screens (src/data/shots.ts): every one has its file, the size the list
// says, a size fit for the web, and words for a reader who cannot see it. On the built pages each
// is a figure with that alt text and a caption, served from the site itself.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import { build, builtFiles, read, requireBuild, site } from './build.mjs';

// Node 22.18 and later strip the types from a .ts file on import.
const { shots } = await import(join(site, 'src/data/shots.ts'));
const folder = join(site, 'static/img/shots');
const names = Object.keys(shots);
const filesOf = (name) => (shots[name].kind === 'report' ? [`${name}-light.webp`, `${name}-dark.webp`] : [`${name}.webp`]);

/** The width and height of a WebP file, from its header. */
export function webpSize(bytes) {
  assert.equal(bytes.toString('latin1', 0, 4) + bytes.toString('latin1', 8, 12), 'RIFFWEBP', 'not a WebP file');
  const kind = bytes.toString('latin1', 12, 16);
  if (kind === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  throw new Error(`unknown WebP kind "${kind}"`);
}

describe('the picture files', () => {
  test('every picture in the list has its files, and the folder holds no other file', () => {
    assert.ok(names.length > 0, 'the list is empty');
    assert.deepEqual(readdirSync(folder).sort(), names.flatMap(filesOf).sort());
  });

  for (const name of names) {
    test(`${name}: each file is a WebP of the size the list gives`, () => {
      for (const file of filesOf(name)) {
        const { width, height } = webpSize(readFileSync(join(folder, file)));
        assert.deepEqual({ width, height }, { width: shots[name].width, height: shots[name].height }, file);
      }
    });
  }

  test('each file is small enough for the web: 200 kB at most, and 1 MB for them all', () => {
    const sizes = names.flatMap(filesOf).map((file) => [file, statSync(join(folder, file)).size]);
    for (const [file, size] of sizes) assert.ok(size <= 200_000, `${file} is ${size} bytes`);
    const total = sizes.reduce((sum, [, size]) => sum + size, 0);
    assert.ok(total <= 1_000_000, `the pictures total ${total} bytes`);
  });

  test('each picture says what it shows: a full alt text and a caption that names the sample', () => {
    for (const name of names) {
      const { alt, caption } = shots[name];
      assert.ok(alt.length >= 120 && /[.!?"]$/.test(alt), `${name}: the alt text is ${alt.length} characters`);
      assert.ok(caption.length >= 40 && caption.endsWith('.'), `${name}: the caption is "${caption}"`);
      // A reader must be able to tell that the picture is of a sample and not of their own repository.
      assert.match(caption, /sample repository/, `${name}: the caption does not say it is the sample repository`);
    }
    assert.equal(new Set(names.map((n) => shots[n].alt)).size, names.length, 'two pictures share an alt text');
  });
});

describe('the pictures on the built pages', () => {
  before(requireBuild);

  const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const text = (html) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());
  const attribute = (tag, name) => decode(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
  /** Every picture figure on a page: its classes, its frames (link and image) and its caption. */
  const figures = (file) =>
    [...read(join(build, file)).matchAll(/<figure class="(shot [^"]*)">([\s\S]*?)<\/figure>/g)].map(([, classes, body]) => ({
      classes,
      frames: [...body.matchAll(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/g)].map(([frame]) => ({ link: /<a\b[^>]*>/.exec(frame)[0], image: /<img\b[^>]*>/.exec(frame)[0] })),
      caption: text(/<figcaption>([\s\S]*?)<\/figcaption>/.exec(body)?.[1] ?? ''),
    }));
  const nameOf = (figure) => /\/img\/shots\/(.+?)(?:-light|-dark)?\.webp$/.exec(attribute(figure.frames[0]?.image ?? '', 'src'))?.[1];

  const placed = {
    'index.html': ['terminal-scope', 'report-start-here', 'report-second'],
    'preflight.html': ['terminal-scope', 'terminal-summary', 'report-first', 'report-changes'],
    'briefing.html': ['terminal-questions', 'terminal-proposal'],
    'cross-check.html': ['report-second'],
  };

  for (const [file, expected] of Object.entries(placed)) {
    test(`${file} shows its pictures, in order: ${expected.join(', ')}`, () => {
      assert.deepEqual(figures(file).map(nameOf), expected);
    });

    test(`${file}: each picture has its alt text, its size, its caption and a link to itself at full size`, () => {
      for (const figure of figures(file)) {
        const shot = shots[nameOf(figure)];
        // On a narrow screen the caption also says that the picture opens at full size.
        assert.equal(figure.caption, `${shot.caption} Open the picture to see it at full size.`);
        assert.equal(figure.frames.length, shot.kind === 'report' ? 2 : 1, 'a report has a light and a dark file');
        for (const { link, image } of figure.frames) {
          const src = attribute(image, 'src');
          assert.equal(attribute(image, 'alt'), shot.alt);
          // Shown at half the file's size, so it stays sharp on a dense screen; the size also keeps the page from jumping.
          assert.deepEqual([attribute(image, 'width'), attribute(image, 'height')], [String(shot.width / 2), String(shot.height / 2)]);
          assert.equal(attribute(image, 'loading'), 'lazy');
          assert.equal(attribute(link, 'href'), src);
          assert.ok(existsSync(join(build, src)), `${src} is not in the build`);
        }
      }
    });
  }

  test('every picture in the list is on a page', () => {
    const shown = new Set(Object.keys(placed).flatMap((file) => figures(file).map(nameOf)));
    assert.deepEqual(names.filter((name) => !shown.has(name)), []);
  });

  test('a report picture has a light and a dark file, and the stylesheet shows the one that matches the theme', () => {
    for (const file of Object.keys(placed)) {
      for (const figure of figures(file).filter((f) => f.frames.length === 2)) {
        const themes = figure.frames.map(({ link, image }) => [/only-(light|dark)/.exec(attribute(link, 'class'))?.[1], /-(light|dark)\.webp$/.exec(attribute(image, 'src'))?.[1]]);
        assert.deepEqual(themes, [['light', 'light'], ['dark', 'dark']], file);
      }
    }
    // With JavaScript off the page has no data-theme and is light, like the rest of the site. So the
    // dark file is hidden by a rule that needs no theme, and only the dark theme swaps the two.
    const css = builtFiles('.css').map(read).join('\n');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => selectors.split(',').map((selector) => ({ selector: selector.trim(), body })));
    const display = (selector) => rules.filter((r) => r.selector === selector).map((r) => /display:\s*([a-z-]+)/.exec(r.body)?.[1]).filter(Boolean);
    assert.deepEqual(display('.shot-frame.only-dark'), ['none'], 'with no theme set, the dark file is not hidden');
    assert.deepEqual(display('html[data-theme=dark] .shot-frame.only-dark'), ['block'], 'in the dark theme the dark file does not show');
    assert.deepEqual(display('html[data-theme=dark] .shot-frame.only-light'), ['none'], 'in the dark theme the light file is not hidden');
    // Nothing hides the light file unless the theme is dark.
    assert.deepEqual(rules.filter((r) => r.selector.includes('only-light') && !r.selector.includes('data-theme=dark')), []);
  });
});

// The checker itself, so a picture that passes is not passing because the checker is blind.
describe('the size reader', () => {
  const riff = (kind, body) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from(kind), Buffer.alloc(4), body]);

  test('reads a lossless header', () => {
    const body = Buffer.alloc(5);
    body[0] = 0x2f;
    body.writeUInt32LE((1558 - 1) | ((1672 - 1) << 14), 1);
    assert.deepEqual(webpSize(riff('VP8L', body)), { width: 1558, height: 1672 });
  });

  test('reads an extended header', () => {
    const body = Buffer.alloc(10);
    body.writeUIntLE(1490 - 1, 4, 3);
    body.writeUIntLE(570 - 1, 7, 3);
    assert.deepEqual(webpSize(riff('VP8X', body)), { width: 1490, height: 570 });
  });

  test('refuses a file that is not WebP', () => {
    assert.throws(() => webpSize(Buffer.from('\x89PNG\r\n\x1a\n0000IHDR00000000')), /not a WebP file/);
  });
});
