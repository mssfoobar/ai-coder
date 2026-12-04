// The upload plan for pages without ".html". The site links to /preflight, but the build writes
// preflight.html; the bucket must also hold "preflight" or CloudFront answers with index.html.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pageCopies } from '../scripts/page-copies.mjs';

const script = new URL('../scripts/page-copies.mjs', import.meta.url).pathname;

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'page-copies-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test('every page but index.html and 404.html gets a copy without ".html"', () => {
  const dir = fixture({
    'index.html': 'home',
    '404.html': 'missing',
    'assess.html': 'assess',
    'set-up.html': 'set up',
    'guides/first.html': 'first',
    'guides/index.html': 'guides',
    'sitemap.xml': '<urlset/>',
    'assets/js/main.1234.js': '',
    'assets/page.html': 'asset',
  });
  try {
    const keys = pageCopies(dir);
    assert.deepEqual(keys, ['assess', 'guides/first', 'set-up']);
    for (const key of keys) {
      assert.equal(readFileSync(join(dir, key), 'utf8'), readFileSync(join(dir, `${key}.html`), 'utf8'));
    }
    assert.equal(existsSync(join(dir, 'index')), false);
    assert.equal(existsSync(join(dir, '404')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the command prints one key per line', () => {
  const dir = fixture({ 'index.html': '', 'assess.html': 'a', 'set-up.html': 's' });
  try {
    const out = execFileSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.equal(out, 'assess\nset-up\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing build folder stops the deploy', () => {
  const missing = join(tmpdir(), 'page-copies-does-not-exist');
  assert.throws(() => execFileSync(process.execPath, [script, missing], { stdio: 'pipe' }));
});

test('a build with no pages to copy stops the deploy', () => {
  const dir = fixture({ 'index.html': '', '404.html': '' });
  try {
    assert.throws(() => execFileSync(process.execPath, [script, dir], { stdio: 'pipe' }), /no pages/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
