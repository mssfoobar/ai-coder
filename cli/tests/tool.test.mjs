// `aikit tool pack` and `aikit tool import`: the open skills CLI's npm cache as
// its own file beside the bundle, imported once per tool version.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { contentPath, importTool, MARKER, OPEN_CLI, OPEN_CLI_INTEGRITY, packTool, toolFileName, verifyTool } from '../lib/tool.mjs';
import { readTar, writeTar } from '../lib/tar.mjs';
import { sha256 } from '../lib/hash.mjs';
import { scratch } from './fixtures/scratch.mjs';

const FAKE_NPX = join(import.meta.dirname, 'fixtures', 'fake-npx.mjs');
const BIN = join(import.meta.dirname, '..', 'bin', 'aikit.mjs');
// The fake npx's stand-in for the CLI tarball, and where npm's cache keeps it.
const integrityOf = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
const INTEGRITY = integrityOf('the skills tarball');
const TARBALL = contentPath(INTEGRITY);
const DEPENDENCY = contentPath(integrityOf('a dependency tarball'));
const INDEX = `_cacache/index-v5/12/34/${'f'.repeat(60)}`;
const TARBALL_INDEX = `_cacache/index-v5/56/78/${'f'.repeat(60)}`;
const METADATA = contentPath(integrityOf(JSON.stringify({ name: 'skills', versions: { '1.9.0': { dist: { integrity: INTEGRITY } } } })));

function fakePath(t, config = {}) {
  const dir = scratch(t, 'npx-');
  copyFileSync(FAKE_NPX, join(dir, 'npx'));
  chmodSync(join(dir, 'npx'), 0o755);
  writeFileSync(join(dir, 'fake-npx.json'), JSON.stringify(config));
  return `${dir}${delimiter}${process.env.PATH}`;
}

function pack(t, mode = 'ok', { log, env = {} } = {}) {
  const out = scratch(t, 'out-');
  return packTool({ outDir: out, env: { ...process.env, PATH: fakePath(t, { mode, log }), ...env }, integrity: INTEGRITY });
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
  const { index } = verifyTool(readFileSync(r.file), { integrity: INTEGRITY });
  assert.deepEqual(index.files.map((f) => f.path).sort(), [TARBALL, DEPENDENCY, METADATA, INDEX, TARBALL_INDEX].sort());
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
  assert.throws(() => packTool({ outDir: out, env: { ...process.env, PATH: fakePath(t) }, integrity: INTEGRITY }), /already exists/);
});

test('the pinned integrity is the npm registry\'s for skills@1.9.0, and its cache path follows npm\'s layout', () => {
  assert.equal(OPEN_CLI_INTEGRITY, 'sha512-8p27fa6SnpDLrGIpqbhNIHg8+uukR2lg/0qDoKPk85pU3/zyXiU67tEjvXHLrzybBefIAWpWZ2Oc+enlvSSVqg==');
  assert.equal(contentPath(OPEN_CLI_INTEGRITY), '_cacache/content-v2/sha512/f2/9d/bb7dae929e90cbac6229a9b84d20783cfaeba4476960ff4a83a0a3e4f39a54dffcf25e253aeed123bd71cbaf3c9b05e7c8016a5667639cf9e9e5bd2495aa');
  assert.throws(() => contentPath('sha1-abc'), /not a sha512 integrity/);
});

test('pack refuses a cache without the CLI tarball of the pinned integrity, writing nothing', (t) => {
  const out = scratch(t, 'out-');
  assert.throws(() => packTool({ outDir: out, env: { ...process.env, PATH: fakePath(t) } }), /holds no skills@1\.9\.0 tarball with the pinned integrity sha512-8p27/);
  assert.deepEqual(readdirSync(out), []);
});

test('import: the cache comes back byte for byte, with a marker, and the printed settings point npm at it offline', (t) => {
  const r = pack(t);
  const to = join(scratch(t, 'site-'), 'npm-cache');
  const out = importTool({ file: r.file, to, integrity: INTEGRITY });
  assert.equal(out.changed, true);
  const got = tree(to);
  const { index, byName } = verifyTool(readFileSync(r.file), { integrity: INTEGRITY });
  for (const f of index.files) assert.equal(got[f.path], byName.get(f.entry).toString('utf8'), f.path);
  assert.equal(got[TARBALL], 'the skills tarball');
  assert.deepEqual(JSON.parse(got[MARKER]), { versions: [OPEN_CLI] });
  assert.equal(Object.keys(got).length, index.files.length + 1);
  assert.ok(out.lines.includes(`export npm_config_cache=${to}`), out.lines.join('\n'));
  assert.ok(out.lines.includes('export npm_config_offline=true'), out.lines.join('\n'));
  // npm keys the cache by the registry it was filled from, so the site must ask that one.
  assert.ok(out.lines.includes('export npm_config_registry=https://registry.npmjs.org/'), out.lines.join('\n'));
});

test('import prints the cache folder as one shell word, whatever it is called', (t) => {
  const r = pack(t);
  const to = join(scratch(t, 'site-'), "a $HOME 'b'");
  const out = importTool({ file: r.file, to, integrity: INTEGRITY });
  const line = out.lines.find((l) => l.startsWith('export npm_config_cache='));
  const read = spawnSync('/bin/sh', ['-c', `${line}\nprintf %s "$npm_config_cache"`], { encoding: 'utf8' });
  assert.equal(read.stdout, to);
});

test('a failed import into a folder it found empty leaves it empty, so the same command can run again', (t) => {
  const r = pack(t);
  const to = scratch(t, 'site-');
  // A file where the cache needs a folder makes the import stop partway.
  rebuilt(r.file, (es) => {
    const ie = es.find((e) => e.name === 'index.json');
    const i = JSON.parse(ie.data);
    i.files.push({ path: '_cacache/tmp/x', entry: 'files/98' }, { path: '_cacache/tmp/x/below', entry: 'files/99' });
    ie.data = Buffer.from(JSON.stringify(i));
    es.push({ name: 'files/98', data: Buffer.from('x') }, { name: 'files/99', data: Buffer.from('y') });
  });
  assert.throws(() => importTool({ file: r.file, to, integrity: INTEGRITY }), /is in the way: not a folder/);
  assert.deepEqual(readdirSync(to), []);
});

test('import is once per tool version: a second import of the same version changes nothing', (t) => {
  const r = pack(t);
  const to = scratch(t, 'cache-');
  importTool({ file: r.file, to, integrity: INTEGRITY });
  writeFileSync(join(to, INDEX), 'changed by npm since\n');
  const again = importTool({ file: r.file, to, integrity: INTEGRITY });
  assert.equal(again.changed, false);
  assert.match(again.lines[0], /already holds skills@1\.9\.0: nothing to do/);
  assert.equal(readFileSync(join(to, INDEX), 'utf8'), 'changed by npm since\n');
});

test('import refuses a folder that holds other things, and never writes through a link', (t) => {
  const r = pack(t);
  const busy = scratch(t, 'busy-');
  writeFileSync(join(busy, 'mine.txt'), 'x');
  assert.throws(() => importTool({ file: r.file, to: busy, integrity: INTEGRITY }), /not empty and no earlier aikit tool import filled it/);
  const linked = scratch(t, 'linked-');
  writeFileSync(join(linked, MARKER), JSON.stringify({ versions: ['skills@0.0.1'] }));
  const elsewhere = scratch(t, 'elsewhere-');
  symlinkSync(elsewhere, join(linked, '_cacache'));
  assert.throws(() => importTool({ file: r.file, to: linked, integrity: INTEGRITY }), /is in the way: not a folder/);
  assert.deepEqual(readdirSync(elsewhere), []);
  // A dangling link where a file goes: the write would create its target.
  const dangling = scratch(t, 'dangling-');
  writeFileSync(join(dangling, MARKER), JSON.stringify({ versions: ['skills@0.0.1'] }));
  mkdirSync(join(dangling, '_cacache', 'index-v5', '12', '34'), { recursive: true });
  const outside = join(elsewhere, 'created.txt');
  symlinkSync(outside, join(dangling, INDEX));
  assert.throws(() => importTool({ file: r.file, to: dangling, integrity: INTEGRITY }), /is in the way: not a file/);
  assert.equal(existsSync(outside), false);
});

const tampered = [
  ['a changed byte in a cache file', (es) => { es.find((e) => e.name === 'files/1').data = Buffer.from('evil'); }, /checksum mismatch/, false],
  ['an entry outside the format', (es) => es.push({ name: 'run.sh', data: Buffer.from('x') }), /unexpected entry run.sh/, true],
  ['a path outside _cacache', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.files[0].path = '../../.bashrc'; i.data = Buffer.from(JSON.stringify(x)); }, /refused path/, true],
  ['a path not under _cacache', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.files[0].path = '_npx/x'; i.data = Buffer.from(JSON.stringify(x)); }, /refused path/, true],
  ['another tool version', (es) => { const i = es.find((e) => e.name === 'index.json'); const x = JSON.parse(i.data); x.version = '9.9.9'; i.data = Buffer.from(JSON.stringify(x)); }, /holds skills@9\.9\.9; this aikit installs with skills@1\.9\.0/, true],
  ['a file entry the index does not name', (es) => es.push({ name: 'files/99', data: Buffer.from('x') }), /does not name/, true],
  ['a cache file whose bytes do not hash to its name, checksums rebuilt', (es) => { const i = JSON.parse(es.find((e) => e.name === 'index.json').data); const dep = i.files.find((f) => f.path === DEPENDENCY).entry; es.find((e) => e.name === dep).data = Buffer.from('evil'); }, /does not hash to its name/, true],
  ['the CLI tarball swapped for another, checksums and content path rebuilt', (es) => { const ie = es.find((e) => e.name === 'index.json'); const i = JSON.parse(ie.data); const f = i.files.find((x) => x.path === TARBALL); es.find((e) => e.name === f.entry).data = Buffer.from('evil'); f.path = contentPath(integrityOf('evil')); ie.data = Buffer.from(JSON.stringify(i)); }, /holds no skills@1\.9\.0 tarball with the pinned integrity/, true],
  ['the CLI\'s metadata pointing at another tarball, all hashes rebuilt', (es) => {
    const evil = Buffer.from('evil tarball');
    const meta = Buffer.from(JSON.stringify({ name: 'skills', versions: { '1.9.0': { dist: { integrity: integrityOf(evil) } } } }));
    const ie = es.find((e) => e.name === 'index.json');
    const i = JSON.parse(ie.data);
    es.push({ name: 'files/90', data: evil }, { name: 'files/91', data: meta });
    i.files.push({ path: contentPath(integrityOf(evil)), entry: 'files/90' }, { path: contentPath(integrityOf(meta)), entry: 'files/91' });
    const json = JSON.stringify({ key: 'make-fetch-happen:request-cache:https://registry.npmjs.org/skills', integrity: integrityOf(meta) });
    es.find((e) => e.name === i.files.find((f) => f.path === INDEX).entry).data = Buffer.from(`${'0'.repeat(40)}\t${json}\n`);
    ie.data = Buffer.from(JSON.stringify(i));
  }, /cached metadata for skills does not name the pinned integrity for 1\.9\.0/, true],
  ['the tarball\'s index entry pointing elsewhere', (es) => {
    const i = JSON.parse(es.find((e) => e.name === 'index.json').data);
    const json = JSON.stringify({ key: 'make-fetch-happen:request-cache:https://registry.npmjs.org/skills/-/skills-1.9.0.tgz', integrity: integrityOf('a dependency tarball') });
    es.find((e) => e.name === i.files.find((f) => f.path === TARBALL_INDEX).entry).data = Buffer.from(`${'0'.repeat(40)}\t${json}\n`);
  }, /index entry for the skills@1\.9\.0 tarball points elsewhere/, true],
  ['no metadata for the CLI', (es) => {
    const i = JSON.parse(es.find((e) => e.name === 'index.json').data);
    es.find((e) => e.name === i.files.find((f) => f.path === INDEX).entry).data = Buffer.from('');
  }, /holds no package metadata for skills/, true],
  ['the CLI\'s metadata from two registries', (es) => {
    const i = JSON.parse(es.find((e) => e.name === 'index.json').data);
    const entry = es.find((e) => e.name === i.files.find((f) => f.path === INDEX).entry);
    const line = entry.data.toString().trim();
    entry.data = Buffer.from(`${line}\n${line.replace('https://registry.npmjs.org/', 'https://mirror.example/npm/')}\n`);
  }, /comes from 2 registries; expected one/, true],
  ['an index line that is not an entry', (es) => {
    const i = JSON.parse(es.find((e) => e.name === 'index.json').data);
    es.find((e) => e.name === i.files.find((f) => f.path === INDEX).entry).data = Buffer.from('garbage\n');
  }, /holds a line that is not an index entry/, true],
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
    assert.throws(() => importTool({ file: r.file, to, integrity: INTEGRITY }), message);
    assert.equal(existsSync(to), false);
  });
}

test('the CLI checks the pinned integrity: pack and import refuse a cache without the real skills@1.9.0 tarball; a wrong call exits 2', (t) => {
  const out = scratch(t, 'out-');
  const packed = spawnSync(process.execPath, [BIN, 'tool', 'pack', '--out', out], { env: { ...process.env, PATH: fakePath(t) }, encoding: 'utf8' });
  assert.equal(packed.status, 1);
  assert.match(packed.stderr, /^aikit: tool file: holds no skills@1\.9\.0 tarball with the pinned integrity sha512-8p27/);
  const r = pack(t);
  const imported = spawnSync(process.execPath, [BIN, 'tool', 'import', r.file, '--to', join(out, 'cache')], { encoding: 'utf8' });
  assert.equal(imported.status, 1);
  assert.match(imported.stderr, /pinned integrity/);
  assert.equal(existsSync(join(out, 'cache')), false);
  for (const args of [['tool', 'import', r.file], ['tool', 'pack'], ['tool', 'nope']]) {
    assert.equal(spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' }).status, 2, args.join(' '));
  }
});
