// S8: a pack bundles, with its own skills and the skills it uses.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTar } from '../lib/tar.mjs';
import { importBundle } from '../lib/import.mjs';
import { fakePackBundle, packRepos } from './fixtures/registry.mjs';
import { git, scratch } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const snapshotOf = (file) => JSON.parse(readTar(readFileSync(file)).find((e) => e.name === 'manifest.json').data);

test('S8 the app pack\'s bundle holds its own and its used skills; the snapshot names each one\'s home pack and carries the root\'s tool list', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = fakePackBundle(fx.appFile, fx.out);
  assert.equal(r.file, join(fx.out, 'app-v0.1.0.tar'));
  const snap = snapshotOf(r.file);
  assert.equal(snap.name, 'app');
  assert.deepEqual(snap.skills.map((s) => [s.name, s.pack, s.at]), [
    ['base', 'platform', 'skills/own/base'], ['tools', 'platform', 'skills/own/tools'], ['app-skill', 'app', 'skills/own/app-skill'],
  ]);
  assert.equal(snap.skills[0].commit, fx.platformCommit);
  assert.deepEqual(snap.prerequisites, fx.appPack.prerequisites);
  assert.ok(!JSON.stringify(snap).includes('platform-tool'));
  // The licence comes from the used skill's home repository.
  assert.match(readTar(readFileSync(r.file)).find((e) => e.name === 'licences/tools.txt').data.toString(), /platform authors/);
});

test('S8 two packs write two files into one folder', LIMIT, (t) => {
  const fx = packRepos(t);
  fakePackBundle(fx.platformFile, fx.out);
  fakePackBundle(fx.appFile, fx.out);
  assert.deepEqual(readdirSync(fx.out).sort(), ['app-v0.1.0.tar', 'platform-v0.1.0.tar']);
  const platform = snapshotOf(join(fx.out, 'platform-v0.1.0.tar'));
  assert.deepEqual(platform.skills.map((s) => s.name), ['base', 'tools', 'extra']);
  assert.equal(platform.skills[0].commit, git(fx.platform.dir, 'rev-parse', 'HEAD'));
  assert.deepEqual(platform.prerequisites, fx.platformPack.prerequisites);
});

test('S8 a used skill that fails the scan stops the bundle, naming the skill and its pack', LIMIT, (t) => {
  const fx = packRepos(t, { platformFiles: { 'skills/tools/FLAG-ME': 'x' } });
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /tools: failed the scan: score 75.*\(a skill of pack platform\)/);
  assert.deepEqual(readdirSync(fx.out), []);
});

test('S8 --write-hashes fills the root pack\'s own entries only', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = fakePackBundle(fx.appFile, fx.out, { writeHashes: true });
  const written = JSON.parse(readFileSync(fx.appFile, 'utf8'));
  assert.equal(written.skills[0].hash, r.snapshot.skills.find((s) => s.name === 'app-skill').hash);
  assert.deepEqual(written.uses, fx.appPack.uses);
});

test('S8 the app pack\'s bundle imports: the snapshot passes the strict check and every skill gets an install line', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = fakePackBundle(fx.appFile, fx.out);
  const site = scratch(t, 'site-');
  git(site, 'init', '-q', '--bare', 'app.git');
  const out = importBundle({ file: r.file, to: join(site, 'app.git') });
  assert.ok(out.lines.some((l) => l.includes('insteadOf https://github.com/acme/app.git')));
  assert.deepEqual(out.lines.filter((l) => l.includes(' add ')).map((l) => /--skill (\S+)/.exec(l)[1]), ['base', 'tools', 'app-skill']);
});

test('S8 the CLI takes --pack, and --manifest as another spelling, but not both', LIMIT, (t) => {
  const fx = packRepos(t);
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  const bin = join(import.meta.dirname, '..', 'bin', 'aikit.mjs');
  const env = { ...process.env, AIKIT_SCANNER: join(import.meta.dirname, 'fixtures', 'fake-scanner.mjs') };
  const both = spawnSync(process.execPath, [bin, 'skills', 'bundle', '--pack', fx.appFile, '--manifest', fx.appFile, '--version', 'v0.1.0', '--out', fx.out], { env, encoding: 'utf8' });
  assert.equal(both.status, 1);
  assert.match(both.stderr, /once/);
  const viaManifest = spawnSync(process.execPath, [bin, 'skills', 'bundle', '--manifest', fx.platformFile, '--version', 'v0.1.0', '--out', fx.out], { env, encoding: 'utf8' });
  assert.equal(viaManifest.status, 0, viaManifest.stderr);
  assert.match(viaManifest.stdout, /platform-v0\.1\.0\.tar/);
});

