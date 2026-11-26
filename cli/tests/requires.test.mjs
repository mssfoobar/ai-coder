// `requires`: a skill's dependencies on other skills in the manifest. The
// bundler pulls them in and refuses a missing or circular one.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadManifest, parseManifest, selectSkills } from '../lib/manifest.mjs';
import { readTar } from '../lib/tar.mjs';
import { importBundle } from '../lib/import.mjs';
import { buildBundle } from '../lib/bundle.mjs';
import { FAKE_SCANNER, fixtureManifest } from './fixtures/registry.mjs';
import { git, scratch, skillMd } from './fixtures/scratch.mjs';

const COMMIT = 'a'.repeat(40);
const ROOT = join(import.meta.dirname, '..', '..');
const entry = (name, requires) => ({ name, kind: 'generic', source: 'file:///x', commit: COMMIT, path: `skills/${name}`, licence: 'MIT', ...(requires ? { requires } : {}) });
const manifest = (...skills) => ({ version: 1, registry: 'https://github.com/acme/skills.git', skills });
const names = (skills) => skills.map((s) => s.name);

test('requires is optional, and a skill comes after the skills it requires', () => {
  const m = parseManifest(manifest(entry('a', ['b', 'c']), entry('b', ['c']), entry('c'), entry('d')));
  assert.deepEqual(names(selectSkills(m)), ['c', 'b', 'a', 'd']);
});

test('naming one skill pulls in what it requires, transitively, and nothing else', () => {
  const m = parseManifest(manifest(entry('a', ['b']), entry('b', ['c']), entry('c'), entry('d')));
  assert.deepEqual(names(selectSkills(m, ['a'])), ['c', 'b', 'a']);
  assert.deepEqual(names(selectSkills(m, ['d'])), ['d']);
  assert.deepEqual(names(selectSkills(m, ['b', 'a', 'b'])), ['c', 'b', 'a']);
});

test('naming a skill the manifest does not list is refused', () => {
  const m = parseManifest(manifest(entry('a')));
  assert.throws(() => selectSkills(m, ['zz']), /no skill named "zz"/);
});

test('a required skill the manifest does not list is refused, naming both', () => {
  assert.throws(() => parseManifest(manifest(entry('grill-me', ['grilling']))), /grill-me.*requires "grilling", which the manifest does not list/);
});

const circular = [
  ['itself', [entry('a', ['a'])], /circular: a requires a/],
  ['two skills', [entry('a', ['b']), entry('b', ['a'])], /circular: a requires b requires a/],
  ['three skills, entered midway', [entry('x'), entry('a', ['b']), entry('b', ['c']), entry('c', ['b'])], /circular: b requires c requires b/],
];
for (const [label, skills, message] of circular) {
  test(`a circular requires is refused: ${label}`, () => {
    assert.throws(() => parseManifest(manifest(...skills)), message);
  });
}

const badShape = [
  ['not a list', 'grilling'],
  ['a bad name', ['Bad Name']],
  ['a non-string', [3]],
  ['a repeated name', ['b', 'b']],
];
for (const [label, requires] of badShape) {
  test(`requires as ${label} is refused`, () => {
    assert.throws(() => parseManifest(manifest(entry('a', requires), entry('b'))), /requires/);
  });
}

test('the real registry/manifest.json: grill-me requires grilling, and bundling grill-me alone pulls grilling in first', () => {
  const m = loadManifest(join(ROOT, 'registry', 'manifest.json'));
  assert.deepEqual(m.skills.find((s) => s.name === 'grill-me').requires, ['grilling']);
  assert.deepEqual(names(selectSkills(m, ['grill-me'])), ['grilling', 'grill-me']);
});

function requiringFixture(t) {
  const fx = fixtureManifest(t, { outsideFiles: { 'skills/tools/gamma/SKILL.md': skillMd('gamma') } });
  const commit = git(fx.outside.dir, 'rev-parse', 'HEAD');
  fx.data.skills[1].requires = ['gamma'];
  fx.data.skills.push({ name: 'gamma', kind: 'outside', source: fx.outside.url, commit, path: 'skills/tools/gamma', licence: 'MIT', hash: '' });
  fx.write();
  return fx;
}

const bundle = (fx, skills) => buildBundle({ manifestFile: fx.file, version: 'v0.1.0', outDir: fx.out, skills, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean' } });
const snapshotOf = (file) => JSON.parse(readTar(readFileSync(file)).find((e) => e.name === 'manifest.json').data);

test('the bundler pulls a required skill in: --skill beta bundles gamma then beta, not alpha', (t) => {
  const fx = requiringFixture(t);
  const r = bundle(fx, ['beta']);
  const snap = snapshotOf(r.file);
  assert.deepEqual(names(snap.skills), ['gamma', 'beta']);
  assert.deepEqual(snap.skills[1].requires, ['gamma']);
  assert.ok(r.entries.some((e) => e.name === 'reports/gamma.json'));
  assert.ok(!r.entries.some((e) => e.name === 'reports/alpha.json'));
});

test('the bundle installs required skills first: mirror import prints gamma\'s line before beta\'s', (t) => {
  const fx = requiringFixture(t);
  const r = bundle(fx, []);
  const site = scratch(t, 'site-');
  git(site, 'init', '-q', '--bare', 'server.git');
  const out = importBundle({ file: r.file, to: join(site, 'server.git') });
  const adds = out.lines.filter((l) => l.includes(' add ')).map((l) => /--skill (\S+)/.exec(l)[1]);
  assert.deepEqual(adds, ['alpha', 'gamma', 'beta']);
});

test('the bundler refuses a manifest whose required skill is missing, before fetching anything', (t) => {
  const fx = fixtureManifest(t);
  fx.data.skills[1].requires = ['grilling'];
  fx.write();
  assert.throws(() => bundle(fx, []), /beta.*requires "grilling", which the manifest does not list/);
});

test('the bundler refuses a circular requires', (t) => {
  const fx = fixtureManifest(t);
  fx.data.skills[0].requires = ['beta'];
  fx.data.skills[1].requires = ['alpha'];
  fx.write();
  assert.throws(() => bundle(fx, []), /circular: alpha requires beta requires alpha/);
});

test('--write-hashes writes each skill\'s own hash when requires reorders them, and leaves a skill not bundled empty', (t) => {
  const fx = requiringFixture(t);
  const write = (skills) => buildBundle({ manifestFile: fx.file, version: `v0.1.${skills.length}`, outDir: fx.out, skills, writeHashes: true, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean' } });
  // beta requires gamma, so the bundle order is gamma, beta: not the manifest's order.
  const r = write(['beta']);
  const own = Object.fromEntries(snapshotOf(r.file).skills.map((s) => [s.name, s.hash]));
  const written = Object.fromEntries(JSON.parse(readFileSync(fx.file, 'utf8')).skills.map((s) => [s.name, s.hash]));
  assert.deepEqual(written, { alpha: '', beta: own.beta, gamma: own.gamma });
  assert.notEqual(own.beta, own.gamma);
});
