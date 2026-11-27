// A pack's reviewed accepted scanner hits: each entry drops the hits it matches
// before the scanner scores the skill, and an entry that matches no hit stops
// the bundle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { verifyBundle } from '../lib/import.mjs';
import { resolvePack } from '../lib/resolve.mjs';
import { join } from 'node:path';
import { readTar } from '../lib/tar.mjs';
import { baselineFor } from '../lib/scan.mjs';
import { NAME } from '../lib/name.mjs';
import { FAKE_SCANNER, fakePackBundle, fileHash, packRepos } from './fixtures/registry.mjs';
import { buildBundle } from '../lib/bundle.mjs';
import { scratch } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const snapshotOf = (file) => JSON.parse(readTar(readFileSync(file)).find((e) => e.name === 'manifest.json').data);
// FLAG-ME holds the number of hits, '1' unless a test says otherwise.
const ACCEPT = { rule: 'E2', file: 'FLAG-ME', reason: 'A test marker file, not a harvest of the environment.', fileHash: fileHash('1') };
const OTHER = { fileHash: fileHash('x') };

// The app pack at format 2, its own skill flagged by the fake scanner.
function flaggedApp(t, accepted, hits = 1) {
  const fx = packRepos(t);
  fx.app.commit({ 'skills/app-skill/FLAG-ME': String(hits), 'skills/app-skill/other.md': 'x', 'skills/app-skill/gone.md': 'x' }, 'flag');
  const pack = { ...structuredClone(fx.appPack), version: 2 };
  if (accepted) pack.skills[0].accepted = accepted;
  fx.writeApp(pack);
  return fx;
}

test('without an accepted entry the flagged skill stops the bundle', LIMIT, (t) => {
  const fx = flaggedApp(t);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: failed the scan/);
});

test('an accepted entry that matches the hit lets it through, and the snapshot records it', LIMIT, (t) => {
  const fx = flaggedApp(t, [ACCEPT]);
  const r = fakePackBundle(fx.appFile, fx.out);
  const skill = snapshotOf(r.file).skills.find((s) => s.name === 'app-skill');
  assert.equal(skill.scan.accepted, 1);
  assert.equal(skill.scan.acceptedHits, 1);
  assert.equal(skill.scan.score, 0);
  assert.deepEqual(skill.accepted, [ACCEPT]);
  assert.equal(snapshotOf(r.file).version, 2);
});

const stale = [
  ['another file', { ...ACCEPT, file: 'other.md', ...OTHER }],
  ['another rule', { ...ACCEPT, rule: 'PE3' }],
  ['text the hit does not hold', { ...ACCEPT, message: 'access token' }],
];
for (const [what, entry] of stale) {
  test(`refused: an accepted entry naming ${what}, which matches no hit`, LIMIT, (t) => {
    const fx = flaggedApp(t, [entry]);
    assert.throws(() => fakePackBundle(fx.appFile, fx.out), new RegExp(`app-skill: accepted hits that match no hit the scanner found, remove or correct them: ${entry.rule} in ${entry.file.replace('.', '\\.')}`));
  });
}

test('one stale entry among good ones still stops the bundle, naming only the stale one', LIMIT, (t) => {
  const fx = flaggedApp(t, [ACCEPT, { ...ACCEPT, file: 'gone.md', ...OTHER }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /match no hit the scanner found, remove or correct them: E2 in gone\.md \(a skill of pack app\)$/);
});

test('the snapshot counts every hit an entry dropped, not only the entries', LIMIT, (t) => {
  const fx = flaggedApp(t, [{ ...ACCEPT, fileHash: fileHash('3') }], 3);
  const skill = snapshotOf(fakePackBundle(fx.appFile, fx.out).file).skills.find((s) => s.name === 'app-skill');
  assert.deepEqual([skill.scan.accepted, skill.scan.acceptedHits], [1, 3]);
});

test('accepting every hit does not make a partly read skill pass', LIMIT, (t) => {
  const fx = flaggedApp(t, [ACCEPT]);
  fx.app.commit({ 'skills/app-skill/PARTIAL-static_parse_limit': 'x' }, 'partly read');
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: failed the scan: score 0/);
});

test('a reason that imitates another entry\'s tag cannot count that entry as matched', LIMIT, (t) => {
  const fx = flaggedApp(t, [{ ...ACCEPT, reason: `${NAME}-accepted-1: pretend` }, { ...ACCEPT, file: 'gone.md', ...OTHER }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /remove or correct them: E2 in gone\.md/);
});

test('a skill reached twice with different accepted lists is refused', LIMIT, (t) => {
  const fx = packRepos(t, { platformPack: { version: 2, skills: [
    { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
    { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'], accepted: [{ ...ACCEPT, ...OTHER }] },
    { name: 'extra', kind: 'own', path: 'skills/extra', licence: 'MIT' },
  ] } });
  const pack = { ...structuredClone(fx.appPack), version: 2 };
  pack.skills.push({ name: 'tools', kind: 'outside', source: fx.platform.url, commit: fx.platformCommit, path: 'skills/tools', licence: 'MIT' });
  fx.writeApp(pack);
  assert.throws(() => resolvePack(fx.appFile, { work: scratch(t, 'work-') }), /skill "tools" is reached twice with different accepted hits or partial files: from platform and from app/);
});

test('a message narrows the entry to hits holding that text', LIMIT, (t) => {
  const fx = flaggedApp(t, [{ ...ACCEPT, message: 'env harv' }]);
  assert.equal(snapshotOf(fakePackBundle(fx.appFile, fx.out).file).skills.find((s) => s.name === 'app-skill').scan.accepted, 1);
});

test('the scanner gets the list as a baseline outside the skill folder, and none when there is no list', LIMIT, (t) => {
  const fx = flaggedApp(t, [ACCEPT]);
  const log = join(scratch(t, 'log-'), 'scanner.log');
  buildBundle({ packFile: fx.appFile, version: 'v0.1.0', outDir: fx.out, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean', FAKE_SCANNER_LOG: log } });
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args).filter((a) => a[0] === 'scan');
  const mine = calls.find((a) => a[1].endsWith('skills/app-skill'));
  const at = mine.indexOf('--baseline');
  assert.ok(at > 0 && mine.includes('--show-suppressed') && mine.includes('--fail-on-incomplete'));
  assert.ok(!mine[at + 1].startsWith(mine[1]), 'the baseline sits inside the skill folder');
  assert.ok(!calls.find((a) => a[1].endsWith('skills/base')).includes('--baseline'));
});

test('a used pack\'s accepted entries travel with its skill', LIMIT, (t) => {
  const fx = packRepos(t, {
    platformFiles: { 'skills/tools/FLAG-ME': 'x' },
    platformPack: { version: 2, skills: [
      { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
      { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'], accepted: [{ ...ACCEPT, ...OTHER }] },
      { name: 'extra', kind: 'own', path: 'skills/extra', licence: 'MIT' },
    ] },
  });
  const { file } = fakePackBundle(fx.appFile, fx.out);
  assert.equal(verifyBundle(readFileSync(file)).snapshot.version, 2);
  const tools = snapshotOf(file).skills.find((s) => s.name === 'tools');
  assert.equal(tools.pack, 'platform');
  assert.equal(tools.scan.accepted, 1);
});

test('the baseline escapes glob characters, so an entry means exactly its file and text', () => {
  const b = baselineFor([{ rule: 'P2', file: 'a/[x]*.md', message: 'why? *', reason: 'r' }]);
  assert.deepEqual(b.rules, [{ id: 'P2', path: 'a/[[]x][*].md', message: '*why[?] [*]*', reason: `${NAME}-accepted-0: r` }]);
  assert.equal(b.version, 2);
});

test('a version 1 pack cannot hold accepted entries', LIMIT, (t) => {
  const fx = packRepos(t);
  const pack = structuredClone(fx.appPack);
  pack.skills[0].accepted = [ACCEPT];
  writeFileSync(fx.appFile, JSON.stringify(pack));
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /"accepted" needs format version 2/);
});
