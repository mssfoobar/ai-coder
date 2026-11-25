// `aikit tool pack` and `aikit tool import`: the open skills CLI's npm cache as
// its own file beside the bundle, imported once per tool version.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, chmodSync, existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { importTool, MARKER, OPEN_CLI, packTool, toolFileName, verifyTool } from '../lib/tool.mjs';
import { readTar, writeTar } from '../lib/tar.mjs';
import { sha256 } from '../lib/hash.mjs';
import { scratch } from './fixtures/scratch.mjs';

const FAKE_NPX = join(import.meta.dirname, 'fixtures', 'fake-npx.mjs');
const BIN = join(import.meta.dirname, '..', 'bin', 'aikit.mjs');

function fakePath(t, config = {}) {
  const dir = scratch(t, 'npx-');
  copyFileSync(FAKE_NPX, join(dir, 'npx'));
  chmodSync(join(dir, 'npx'), 0o755);
  writeFileSync(join(dir, 'fake-npx.json'), JSON.stringify(config));
  return `${dir}${delimiter}${process.env.PATH}`;
}

function pack(t, mode = 'ok', { log, env = {} } = {}) {
  const out = scratch(t, 'out-');
  return packTool({ outDir: out, env: { ...process.env, PATH: fakePath(t, { mode, log }), ...env } });
}

// Every file under a folder, with its bytes.
function tree(dir, prefix = '') {
  const out = {};
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, tree(dir, rel));
    else out[rel] = readFileSync(join(dir, rel), 'utf8');
  }
  return out;
}

// Rebuild a tool file with one change, keeping the checksums right.
function rebuilt(file, change) {
  const entries = readTar(readFileSync(file)).filter((e) => e.name !== 'SHA256SUMS');
  change(entries);
  entries.push({ name: 'SHA256SUMS', data: Buffer.from(entries.map((e) => `${sha256(e.data)}  ${e.name}\n`).join('')) });
  writeFileSync(file, writeTar(entries));
}

test('pack: one file named for the pinned tool version, holding the content cache only, long paths intact', (t) => {
  const r = pack(t);
  assert.equal(r.file.endsWith(`/${toolFileName()}`), true);
  assert.equal(toolFileName(), 'skills-tool-1.9.0.tar');
  assert.equal(r.reported, '1.9.0');
  const { index } = verifyTool(readFileSync(r.file));
  assert.deepEqual(index.files.map((f) => f.path).sort(), [
    `_cacache/content-v2/sha512/ab/cd/${'e'.repeat(124)}`,
    `_cacache/index-v5/12/34/${'f'.repeat(60)}`,
  ]);
  assert.equal(index.tool, 'skills');
  assert.equal(index.version, '1.9.0');
});

test('pack: npx runs the pinned CLI with a fresh cache and home, telemetry off, and no credential from the caller', (t) => {
  const log = join(scratch(t, 'log-'), 'npx.json');
  pack(t, 'ok', { log, env: { GITHUB_TOKEN: 'secret', NPM_TOKEN: 'secret' } });
  const seen = JSON.parse(readFileSync(log, 'utf8'));
  assert.deepEqual(seen.args, ['-y', OPEN_CLI, '--version']);
  assert.equal(seen.env.DISABLE_TELEMETRY, '1');
  assert.equal(seen.env.GITHUB_TOKEN, undefined);
  assert.equal(seen.env.NPM_TOKEN, undefined);
  assert.notEqual(seen.env.HOME, process.env.HOME);
});

test('pack refuses: npx failing, npx leaving no content cache, a link in the cache, an existing output file', (t) => {
  assert.throws(() => pack(t, 'fail'), /could not fill the npm cache: npm error 404/);
  assert.throws(() => pack(t, 'nocache'), /no _cacache folder/);
  assert.throws(() => pack(t, 'link'), /not a file: _cacache\/sneaky/);
  const out = scratch(t, 'out-');
  writeFileSync(join(out, toolFileName()), 'x');
  assert.throws(() => packTool({ outDir: out, env: { ...process.env, PATH: fakePath(t) } }), /already exists/);
});

test('import: the cache comes back byte for byte, with a marker, and the printed settings point npm at it offline', (t) => {
  const r = pack(t);
  const to = join(scratch(t, 'site-'), 'npm-cache');
  const out = importTool({ file: r.file, to });
  assert.equal(out.changed, true);
  const got = tree(to);
  assert.equal(got[`_cacache/content-v2/sha512/ab/cd/${'e'.repeat(124)}`], 'package tarball bytes');
  assert.equal(got[`_cacache/index-v5/12/34/${'f'.repeat(60)}`], 'index line\n');
  assert.deepEqual(JSON.parse(got[MARKER]), { versions: [OPEN_CLI] });
  assert.equal(Object.keys(got).length, 3);
  assert.ok(out.lines.includes(`export npm_config_cache=${to} npm_config_offline=true`), out.lines.join('\n'));
});

test('import is once per tool version: a second import of the same version changes nothing', (t) => {
  const r = pack(t);
  const to = scratch(t, 'cache-');
  importTool({ file: r.file, to });
  writeFileSync(join(to, '_cacache', 'index-v5', '12', '34', 'f'.repeat(60)), 'changed by npm since\n');
  const again = importTool({ file: r.file, to });
  assert.equal(again.changed, false);
  assert.match(again.lines[0], /already holds skills@1\.9\.0: nothing to do/);
  assert.equal(readFileSync(join(to, '_cacache', 'index-v5', '12', '34', 'f'.repeat(60)), 'utf8'), 'changed by npm since\n');
});

test('import refuses a folder that holds other things, and never writes through a link', (t) => {
  const r = pack(t);
  const busy = scratch(t, 'busy-');
  writeFileSync(join(busy, 'mine.txt'), 'x');
  assert.throws(() => importTool({ file: r.file, to: busy }), /not empty and no earlier aikit tool import filled it/);
  const linked = scratch(t, 'linked-');
  writeFileSync(join(linked, MARKER), JSON.stringify({ versions: ['skills@0.0.1'] }));
  const elsewhere = scratch(t, 'elsewhere-');
  symlinkSync(elsewhere, join(linked, '_cacache'));
  assert.throws(() => importTool({ file: r.file, to: linked }), /is in the way: not a folder/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

const tampered = [
  ['a changed byte in a cache file', (es) => { es.find((e) => e.name === 'files/1').data = Buffer.from('evil'); }, /checksum mismatch/, false],
  ['an entry outside the format', (es) => es.push({ name: 'run.sh', data: Buffer.from('x') }), /unexpected entry run.sh/, true],
  ['a path outside _cacache', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.files[0].path = '../../.bashrc'; i.data = Buffer.from(JSON.stringify(x)); }, /refused path/, true],
  ['a path not under _cacache', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.files[0].path = '_npx/x'; i.data = Buffer.from(JSON.stringify(x)); }, /refused path/, true],
  ['another tool version', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.version = '9.9.9'; i.data = Buffer.from(JSON.stringify(x)); }, /holds skills@9\.9\.9; this aikit installs with skills@1\.9\.0/, true],
  ['a file entry the index does not name', (es) => es.push({ name: 'files/99', data: Buffer.from('x') }), /does not name/, true],
  ['one entry named twice', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.files[1].entry = x.files[0].entry; i.data = Buffer.from(JSON.stringify(x)); }, /bad entry/, true],
];
for (const [label, change, message, keepSums] of tampered) {
  test(`import refuses a tool file with ${label}, writing nothing`, (t) => {
    const r = pack(t);
    if (keepSums) rebuilt(r.file, change);
    else {
      const entries = readTar(readFileSync(r.file));
      change(entries);
      writeFileSync(r.file, writeTar(entries));
    }
    const to = join(scratch(t, 'site-'), 'cache');
    assert.throws(() => importTool({ file: r.file, to }), message);
    assert.equal(existsSync(to), false);
  });
}

test('the CLI: `aikit tool pack --out` and `aikit tool import <file> --to` print what to do; a wrong call exits 2', (t) => {
  const out = scratch(t, 'out-');
  const env = { ...process.env, PATH: fakePath(t) };
  const packed = spawnSync(process.execPath, [BIN, 'tool', 'pack', '--out', out], { env, encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  assert.match(packed.stdout, /wrote .*skills-tool-1\.9\.0\.tar .*2 cache files; skills --version: 1\.9\.0/);
  const to = join(out, 'cache');
  const imported = spawnSync(process.execPath, [BIN, 'tool', 'import', join(out, toolFileName()), '--to', to], { encoding: 'utf8' });
  assert.equal(imported.status, 0, imported.stderr);
  assert.match(imported.stdout, new RegExp(`^export npm_config_cache=${to} npm_config_offline=true$`, 'm'));
  for (const args of [['tool', 'import', join(out, toolFileName())], ['tool', 'pack'], ['tool', 'nope']]) {
    assert.equal(spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' }).status, 2, args.join(' '));
  }
});
