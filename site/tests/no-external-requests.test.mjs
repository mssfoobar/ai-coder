// No request leaves the site: the host serves it with a content policy that allows files
// from the site's own address, so a font or script from elsewhere would be blocked.
// This proves only that: whether inline scripts and data: images pass that policy is checked
// in a browser once the site is deployed, not here.
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { builtFiles, read, requireBuild, shown } from './build.mjs';
import { externalLoadsInCss, externalLoadsInHtml } from './requests.mjs';

describe('the built site', () => {
  before(requireBuild);

  test('no page loads anything from another host', () => {
    const pages = builtFiles('.html');
    assert.ok(pages.length >= 3, `expected the three pages, found ${pages.length} .html files`);
    const found = pages.flatMap((file) => externalLoadsInHtml(read(file)).map((url) => `${shown(file)}: ${url}`));
    assert.deepEqual(found, []);
  });

  test('no stylesheet loads anything from another host', () => {
    const sheets = builtFiles('.css');
    assert.ok(sheets.length >= 1, 'no .css in the build');
    const found = sheets.flatMap((file) => externalLoadsInCss(read(file)).map((url) => `${shown(file)}: ${url}`));
    assert.deepEqual(found, []);
  });
});

// The checker itself, so a page that passes is not passing because the checker is blind.
describe('the checker', () => {
  const page = (body) => `<!doctype html><html><head></head><body>${body}</body></html>`;

  for (const [what, html] of [
    ['a Google Fonts stylesheet', '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">'],
    ['a preconnect', '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'],
    ['an icon with no quotes', '<link rel=icon href=https://cdn.example.com/f.ico>'],
    ['a script', '<script src="https://cdn.example.com/a.js"></script>'],
    ['a protocol-relative script', "<script src='//cdn.example.com/a.js'></script>"],
    ['an image', '<img alt="" src="http://example.com/a.png">'],
    ['an image in a srcset', '<img alt="" src="/a.png" srcset="/a.png 1x, https://example.com/a@2x.png 2x">'],
    ['a frame', '<iframe src="https://www.youtube.com/embed/x"></iframe>'],
    ['an inline style', '<div style="background:url(https://example.com/b.png)"></div>'],
    ['a style block', '<style>@import "https://example.com/x.css";</style>'],
    ['an SVG filter image', '<svg><filter id="f"><feImage href="https://example.com/a.png"/></filter></svg>'],
    ['an SVG use', '<svg><use xlink:href="https://example.com/s.svg#i"></use></svg>'],
    ['a ping on a plain link', '<a href="/assess" ping="https://example.com/track">assess</a>'],
    ['a refresh to another host', '<meta http-equiv="refresh" content="0; url=https://example.com/">'],
  ]) {
    test(`catches ${what}`, () => assert.equal(externalLoadsInHtml(page(html)).length, 1));
  }

  for (const [what, html] of [
    ['a plain link to GitHub', '<a href="https://github.com/mssfoobar/ai-coder">kit</a>'],
    ['a canonical link', '<link rel="canonical" href="https://example.com/assess">'],
    ['a same-site script and stylesheet', '<script src="/assets/js/main.js"></script><link rel="stylesheet" href="/assets/css/s.css">'],
    ['an address inside an inline script', '<script>const u = "<img src=https://example.com/x.png>";</script>'],
    ['a data image', '<img alt="" src="data:image/png;base64,AAAA">'],
    ['a link inside an SVG', '<svg><a href="https://github.com/mssfoobar/ai-coder"><text>kit</text></a></svg>'],
    ['a refresh on the same site', '<meta http-equiv="refresh" content="0; url=/assess">'],
  ]) {
    test(`allows ${what}`, () => assert.deepEqual(externalLoadsInHtml(page(html)), []));
  }

  test('catches @import and url() to another host in CSS', () => {
    const css = '@import url("https://fonts.googleapis.com/css2?family=Inter"); @import \'//x.example/y.css\'; a { background: url(https://example.com/a.png) }';
    assert.equal(externalLoadsInCss(css).length, 3);
  });

  test('catches bare strings in image-set()', () => {
    assert.equal(externalLoadsInCss('a { background: image-set("https://example.com/a.png" 1x, "/b.png" 2x) }').length, 1);
  });

  test('a "/*" inside a string does not hide a url() after it', () => {
    const css = 'a { content: "/*" } b { background: url(https://example.com/b.png) } c { content: "*/" }';
    assert.equal(externalLoadsInCss(css).length, 1);
  });

  test('allows same-site and data URLs in CSS, even when the data holds an address', () => {
    const css = `a { background: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"><path fill="rgba(0,0,0,0.5)"/></svg>') } b { background: url(/img/a.png) } /* url(https://example.com/c.png) */`;
    assert.deepEqual(externalLoadsInCss(css), []);
  });
});
