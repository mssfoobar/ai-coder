// `aikit skills bundle`: two fixture skills in, one file out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTar } from '../lib/tar.mjs';
import { sha256, skillHash } from '../lib/hash.mjs';
import { bundleIn, fakeBundle, fixtureManifest } from './fixtures/registry.mjs';
import { git, scratch, skillMd } from './fixtures/scratch.mjs';

const entriesOf = (file) => Object.fromEntries(readTar(readFileSync(file)).map((e) => [e.name, e.data]));

function cloneBundle(t, data) {
  const dir = scratch(t, 'clone-');
  const file = join(dir, 'repo.bundle');
  writeFileSync(file, data);
  git(dir, 'clone', '-q', file, 'repo');
  return join(dir, 'repo');
}

test('one file out, holding both skills, the manifest snapshot, reports, licences and checksums', (t) => {
  const { fx, result } = bundleIn(t);
  assert.equal(result.file, join(fx.out, 'skills-v0.1.0.tar'));
  const files = entriesOf(result.file);
  assert.deepEqual(Object.keys(files).sort(), [
    'SHA256SUMS', 'licences/alpha.txt', 'licences/beta.txt', 'manifest.json',
    'repo.bundle', 'reports/alpha.json', 'reports/beta.json',
  ]);
  // Every other entry is in the checksum list, with its digest.
  const sums = Object.fromEntries(files.SHA256SUMS.toString().trim().split('\n').map((l) => l.split('  ').reverse()));
  for (const [name, data] of Object.entries(files)) {
    if (name !== 'SHA256SUMS') assert.equal(sums[name], sha256(data), name);
  }
  assert.equal(Object.keys(sums).length, 6);
  // The snapshot holds every hash and scan result.
  const snap = JSON.parse(files['manifest.json']);
  assert.equal(snap.tag, 'v0.1.0');
  for (const s of snap.skills) {
    assert.match(s.hash, /^[0-9a-f]{64}$/);
    assert.deepEqual([s.scan.tool, s.scan.version, s.scan.result], ['skillspector', '2.13.7', 'pass']);
  }
  assert.match(files['licences/beta.txt'].toString(), /MIT License/);
  assert.match(files['licences/alpha.txt'].toString(), /No licence file .*UNLICENSED/s);
  // The git bundle holds both skills under skills/<kind>/<name>/ at the tag.
  const repo = cloneBundle(t, files['repo.bundle']);
  assert.equal(git(repo, 'rev-parse', 'v0.1.0^{commit}'), snap.commit);
  assert.equal(skillHash(join(repo, 'skills/generic/alpha')), snap.skills[0].hash);
  assert.equal(skillHash(join(repo, 'skills/outside/beta')), snap.skills[1].hash);
  assert.equal(readFileSync(join(repo, 'licences/beta.txt'), 'utf8'), files['licences/beta.txt'].toString());
});

test('a wrong hash in the manifest stops it, naming the skill', (t) => {
  const fx = fixtureManifest(t);
  fx.data.skills[1].hash = 'f'.repeat(64);
  fx.write();
  assert.throws(() => fakeBundle(t, fx), /beta: hash .* differs from the manifest's f{64}/);
});

test('without --write-hashes the manifest file is byte-identical afterwards', (t) => {
  const fx = fixtureManifest(t);
  const before = readFileSync(fx.file);
  fakeBundle(t, fx);
  assert.ok(readFileSync(fx.file).equals(before));
});

test('--write-hashes fills the empty hashes, and the next run checks them', (t) => {
  const fx = fixtureManifest(t);
  const first = fakeBundle(t, fx, { writeHashes: true });
  const written = JSON.parse(readFileSync(fx.file, 'utf8'));
  assert.deepEqual(written.skills.map((s) => s.hash), first.snapshot.skills.map((s) => s.hash));
  assert.doesNotThrow(() => fakeBundle(t, fx, { version: 'v0.1.1' }));
});

test('the same inputs give the same hashes and the same commit', (t) => {
  const fx = fixtureManifest(t);
  const a = fakeBundle(t, fx, { version: 'v0.1.0' });
  const b = fakeBundle(t, { ...fx, out: scratch(t, 'out2-') }, { version: 'v0.1.0' });
  assert.deepEqual(a.snapshot.skills.map((s) => s.hash), b.snapshot.skills.map((s) => s.hash));
  assert.equal(a.snapshot.commit, b.snapshot.commit);
});

test('a scan finding in one skill stops it, naming that skill', (t) => {
  const fx = fixtureManifest(t, { outsideFiles: { 'skills/tools/beta/FLAG-ME': 'x' } });
  assert.throws(() => fakeBundle(t, fx), /beta: failed the scan/);
  assert.deepEqual(readdirSync(fx.out), []);
});

test('a scanner that changes the skill folder stops it', (t) => {
  const fx = fixtureManifest(t);
  assert.throws(() => fakeBundle(t, fx, { mode: 'tamper' }), /alpha: the scanner changed the skill folder/);
});

test('an outside skill with no licence file stops it', (t) => {
  const fx = fixtureManifest(t);
  git(fx.outside.dir, 'rm', '-q', 'LICENSE');
  const gone = fx.outside.commit({}, 'drop licence');
  fx.data.skills[1].commit = gone;
  fx.write();
  assert.throws(() => fakeBundle(t, fx), /beta: an outside skill must carry its licence file/);
});

test('a licence file that is a symlink is never read', (t) => {
  const secret = join(scratch(t, 'secret-'), 'id_key');
  writeFileSync(secret, 'PRIVATE KEY');
  const fx = fixtureManifest(t);
  git(fx.outside.dir, 'rm', '-q', 'LICENSE');
  symlinkSync(secret, join(fx.outside.dir, 'LICENSE'));
  fx.data.skills[1].commit = fx.outside.commit({}, 'licence is a link');
  fx.write();
  assert.throws(() => fakeBundle(t, fx), /beta: an outside skill must carry its licence file/);
  fx.data.skills[1].kind = 'generic';
  fx.write();
  const files = entriesOf(fakeBundle(t, fx).file);
  assert.doesNotMatch(files['licences/beta.txt'].toString(), /PRIVATE KEY/);
});

test('a skill that ships a .gitignore keeps every hashed file, and the bundle is re-hashed from git', (t) => {
  const fx = fixtureManifest(t, { outsideFiles: { 'skills/tools/beta/.gitignore': '*.log\n' } });
  writeFileSync(join(fx.outside.dir, 'skills/tools/beta/example.log'), 'tracked despite the ignore rule\n');
  git(fx.outside.dir, 'add', '-f', 'skills/tools/beta/example.log');
  fx.data.skills[1].commit = fx.outside.commit({}, 'force-add a log');
  fx.write();
  const { file, snapshot } = fakeBundle(t, fx);
  const repo = cloneBundle(t, entriesOf(file)['repo.bundle']);
  assert.equal(readFileSync(join(repo, 'skills/outside/beta/example.log'), 'utf8'), 'tracked despite the ignore rule\n');
  assert.equal(skillHash(join(repo, 'skills/outside/beta')), snapshot.skills[1].hash);
});

test('refused: a file name holding a backslash', (t) => {
  const fx = fixtureManifest(t, { outsideFiles: { 'skills/tools/beta/a\\b.md': 'x' } });
  assert.throws(() => fakeBundle(t, fx), /beta: a file name holds a backslash: a\\b\.md/);
});

test('a manifest name that differs from the skill\'s own stops it', (t) => {
  const fx = fixtureManifest(t, { extraSkills: { 'agents/skills/gamma/SKILL.md': skillMd('not-gamma') } });
  fx.data.skills[0] = { ...fx.data.skills[0], name: 'gamma', path: 'agents/skills/gamma' };
  fx.write();
  assert.throws(() => fakeBundle(t, fx), /"gamma" differs from the skill's own name "not-gamma"/);
});

test('refused: a version that is not vX.Y.Z, or an output file that already exists', (t) => {
  const fx = fixtureManifest(t);
  assert.throws(() => fakeBundle(t, fx, { version: 'main' }), /version/);
  fakeBundle(t, fx);
  assert.throws(() => fakeBundle(t, fx), /already exists/);
});
