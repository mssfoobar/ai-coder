// `aikit mirror import`: check every checksum, then push the tag to the site's repository.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { importBundle } from '../lib/import.mjs';
import { OPEN_CLI } from '../lib/tool.mjs';
import { readTar, writeTar } from '../lib/tar.mjs';
import { sha256, skillHash } from '../lib/hash.mjs';
import { bundleIn, fakeBundle, fixtureManifest } from './fixtures/registry.mjs';
import { git, scratch, writeFiles } from './fixtures/scratch.mjs';

function site(t) {
  const dir = scratch(t, 'site-');
  git(dir, 'init', '-q', '--bare', 'skills.git');
  return { dir: join(dir, 'skills.git'), url: `file://${join(dir, 'skills.git')}` };
}
const refs = (bare) => git(bare, 'for-each-ref', '--format=%(refname) %(objectname)');

test('import into a bare repository: the tag and both skills are there', (t) => {
  const { result } = bundleIn(t);
  const s = site(t);
  const out = importBundle({ file: result.file, to: s.url });
  assert.equal(refs(s.dir), `refs/tags/v0.1.0 ${result.snapshot.commit}`);
  const clone = join(scratch(t, 'check-'), 'c');
  git('/', 'clone', '-q', '--branch', 'v0.1.0', s.url, clone);
  for (const skill of result.snapshot.skills) assert.equal(skillHash(join(clone, skill.at)), skill.hash);
  // What a site developer needs.
  assert.ok(out.lines.includes(`git config --global url.${s.url}.insteadOf https://github.com/acme/skills.git`), out.lines.join('\n'));
  for (const name of ['alpha', 'beta']) {
    assert.ok(out.lines.includes(`DISABLE_TELEMETRY=1 npx -y ${OPEN_CLI} add acme/skills@v0.1.0 --skill ${name} -y`), name);
  }
});

test('one flipped byte anywhere in the bundle: refused, and the site repository stays empty', (t) => {
  const { result } = bundleIn(t);
  const good = readFileSync(result.file);
  const entries = readTar(good);
  const firstData = 512;
  const padding = 512 + entries[0].data.length + 1;
  const offsets = [0, 100, 150, firstData, firstData + 20, padding, good.length - 600, good.length - 1];
  for (const at of offsets) {
    const s = site(t);
    const bad = Buffer.from(good);
    bad[at] ^= 0x01;
    const file = join(scratch(t, 'flip-'), 'b.tar');
    writeFileSync(file, bad);
    assert.throws(() => importBundle({ file, to: s.url }), /bundle:/, `offset ${at}`);
    assert.equal(refs(s.dir), '', `offset ${at}`);
  }
});

test('refused: an entry missing from the checksum list, or a checksum that does not match', (t) => {
  const { result } = bundleIn(t);
  const entries = readTar(readFileSync(result.file));
  const dir = scratch(t, 'craft-');
  const extra = [...entries.slice(0, -1), { name: 'reports/extra.json', data: Buffer.from('{}') }, entries.at(-1)];
  writeFileSync(join(dir, 'extra.tar'), writeTar(extra));
  const s = site(t);
  assert.throws(() => importBundle({ file: join(dir, 'extra.tar'), to: s.url }), /not in SHA256SUMS: reports\/extra\.json/);
  // A changed entry with a recomputed archive is still caught by the checksum list.
  const changed = entries.map((e) => (e.name === 'licences/beta.txt' ? { ...e, data: Buffer.from('changed') } : e));
  writeFileSync(join(dir, 'changed.tar'), writeTar(changed));
  assert.throws(() => importBundle({ file: join(dir, 'changed.tar'), to: s.url }), /checksum mismatch: licences\/beta\.txt/);
  assert.equal(refs(s.dir), '');
  assert.notEqual(sha256(Buffer.from('changed')), '');
});

// Rebuild a bundle around a changed git tree, with every checksum recomputed, as
// someone who can edit the file could. `change(repo)` edits a clone at the tag.
function rebuilt(t, result, change) {
  const byName = Object.fromEntries(readTar(readFileSync(result.file)).map((e) => [e.name, e.data]));
  const dir = scratch(t, 'rebuilt-');
  writeFileSync(join(dir, 'orig.bundle'), byName['repo.bundle']);
  git(dir, 'clone', '-q', '--branch', 'v0.1.0', join(dir, 'orig.bundle'), 'r');
  const r = join(dir, 'r');
  change(r);
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'changed');
  git(r, 'tag', '-f', 'v0.1.0');
  git(r, 'bundle', 'create', '-q', join(dir, 'new.bundle'), 'HEAD', 'v0.1.0');
  const snap = JSON.parse(byName['manifest.json']);
  snap.commit = git(r, 'rev-parse', 'HEAD');
  const list = Object.entries({ ...byName, 'repo.bundle': readFileSync(join(dir, 'new.bundle')), 'manifest.json': Buffer.from(JSON.stringify(snap)) })
    .filter(([name]) => name !== 'SHA256SUMS').map(([name, data]) => ({ name, data }));
  list.push({ name: 'SHA256SUMS', data: Buffer.from(list.map((e) => `${sha256(e.data)}  ${e.name}\n`).join('')) });
  writeFileSync(join(dir, 'b.tar'), writeTar(list));
  return { file: join(dir, 'b.tar'), dir };
}

test('refused: a git bundle swapped for one whose skill differs, with every checksum recomputed', (t) => {
  const { result } = bundleIn(t);
  const { file } = rebuilt(t, result, (r) => writeFileSync(join(r, 'skills/outside/beta/SKILL.md'), 'changed, never scanned\n'));
  const s = site(t);
  assert.throws(() => importBundle({ file, to: s.url }), /beta: the bundled tree hashes to/);
  assert.equal(refs(s.dir), '');
});

test('refused: a bundled skill folder that is a symlink, even to the same content', (t) => {
  const { result } = bundleIn(t);
  const copy = scratch(t, 'same-');
  const { file } = rebuilt(t, result, (r) => {
    cpSync(join(r, 'skills/outside/beta'), copy, { recursive: true });
    rmSync(join(r, 'skills/outside/beta'), { recursive: true });
    symlinkSync(copy, join(r, 'skills/outside/beta'));
  });
  const s = site(t);
  assert.throws(() => importBundle({ file, to: s.url }), /holds links or submodules: skills\/outside\/beta/);
  assert.equal(refs(s.dir), '');
});

test('refused: files the skill hash skips, or a skill the manifest does not name, added with every hash unchanged', (t) => {
  const { result } = bundleIn(t);
  const s = site(t);
  for (const [what, add] of [
    ['__pycache__', { 'skills/outside/beta/__pycache__/run.cpython-312.pyc': 'bytecode' }],
    ['metadata.json', { 'skills/outside/beta/metadata.json': '{}' }],
    ['another skill', { 'skills/outside/gamma/SKILL.md': '---\nname: gamma\n---\n' }],
  ]) {
    const { file } = rebuilt(t, result, (r) => writeFiles(r, add));
    assert.throws(() => importBundle({ file, to: s.url }), new RegExp(`outside the hashed skills and licences: ${Object.keys(add)[0].replaceAll('.', '\\.')}`), what);
    assert.equal(refs(s.dir), '', what);
  }
});

test('checking a bundle\'s tree runs no filter from the user\'s git config', (t) => {
  const { result } = bundleIn(t);
  const { file, dir } = rebuilt(t, result, (r) => writeFileSync(join(r, '.gitattributes'), '* filter=evil\n'));
  const marker = join(dir, 'ran');
  writeFileSync(join(dir, 'gitconfig'), `[filter "evil"]\n\tsmudge = "touch '${marker}'; cat"\n\tclean = cat\n`);
  const s = site(t);
  assert.throws(
    () => importBundle({ file, to: s.url, env: { ...process.env, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig') } }),
    /outside the hashed skills and licences: \.gitattributes/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(refs(s.dir), '');
});

test('a second import of the same bundle is harmless', (t) => {
  const { result } = bundleIn(t);
  const s = site(t);
  importBundle({ file: result.file, to: s.url });
  const before = refs(s.dir);
  assert.doesNotThrow(() => importBundle({ file: result.file, to: s.url }));
  assert.equal(refs(s.dir), before);
});

test('a later bundle adds its tag beside the earlier one', (t) => {
  const fx = fixtureManifest(t);
  const s = site(t);
  importBundle({ file: fakeBundle(t, fx, { version: 'v0.1.0' }).file, to: s.url });
  fx.ours.commit({ 'agents/skills/alpha/SKILL.md': readFileSync(join(fx.ours.dir, 'agents/skills/alpha/SKILL.md'), 'utf8') + 'more\n' });
  fx.data.skills[0].commit = git(fx.ours.dir, 'rev-parse', 'HEAD');
  fx.write();
  importBundle({ file: fakeBundle(t, fx, { version: 'v0.2.0' }).file, to: s.url });
  assert.deepEqual(refs(s.dir).split('\n').map((l) => l.split(' ')[0]), ['refs/tags/v0.1.0', 'refs/tags/v0.2.0']);
});

test('refused: the site already has that tag at another commit', (t) => {
  const fx = fixtureManifest(t);
  const s = site(t);
  importBundle({ file: fakeBundle(t, fx).file, to: s.url });
  fx.ours.commit({ 'agents/skills/alpha/extra.md': 'changed\n' });
  fx.data.skills[0].commit = git(fx.ours.dir, 'rev-parse', 'HEAD');
  fx.write();
  const other = fakeBundle(t, { ...fx, out: scratch(t, 'o-') });
  assert.throws(() => importBundle({ file: other.file, to: s.url }), /push failed/);
});

test('a relative --to is taken from the current folder and printed as an absolute address', (t) => {
  const { result } = bundleIn(t);
  const s = site(t);
  const cwd = process.cwd();
  process.chdir(join(s.dir, '..'));
  try {
    const out = importBundle({ file: result.file, to: 'skills.git' });
    assert.ok(out.lines.some((l) => l.startsWith(`git config --global url.file://${s.dir}.insteadOf `)), out.lines.join('\n'));
  } finally {
    process.chdir(cwd);
  }
  assert.equal(refs(s.dir), `refs/tags/v0.1.0 ${result.snapshot.commit}`);
});

test('refused: a --to that git would read as an option', (t) => {
  const { result } = bundleIn(t);
  assert.throws(() => importBundle({ file: result.file, to: '--receive-pack=touch x' }), /--to/);
});
