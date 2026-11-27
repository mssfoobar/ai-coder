// A pack's reviewed partly read files: a skill the scanner could read only in
// part passes when every such file is named and reviewed, and an entry that
// names no partly read file stops the bundle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTar } from '../lib/tar.mjs';
import { buildBundle } from '../lib/bundle.mjs';
import { parseManifest } from '../lib/manifest.mjs';
import { resolvePack } from '../lib/resolve.mjs';
import { FAKE_SCANNER, fakePackBundle, fileHash, packRepos } from './fixtures/registry.mjs';
import { scratch, skillMd } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const snapshotOf = (file) => JSON.parse(readTar(readFileSync(file)).find((e) => e.name === 'manifest.json').data);
const PARSE = { file: 'PARTIAL-static_parse_limit', code: 'static_parse_limit', reason: 'A TypeScript sample builds a URL in a template literal; read in full by a person, no shell.', fileHash: fileHash('x') };
const IMAGE = { file: 'PARTIAL-opaque_content', code: 'opaque_content', reason: 'The product logo, a PNG; an image carries no instructions.', fileHash: fileHash('x') };

// The app pack at format 2, its own skill holding the given partly read files.
function partialApp(t, files, partial, more = {}) {
  const fx = packRepos(t);
  fx.app.commit(Object.fromEntries(files.map((f) => [`skills/app-skill/${f}`, 'x'])), 'partly read');
  const pack = { ...structuredClone(fx.appPack), version: 2 };
  if (partial) pack.skills[0].partial = partial;
  Object.assign(pack.skills[0], more);
  fx.writeApp(pack);
  return fx;
}
const appSkill = (r) => snapshotOf(r.file).skills.find((s) => s.name === 'app-skill');

test('without a partial list, a partly read skill fails, as before', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: failed the scan: score 0/);
});

test('with every partly read file named, the skill passes and the snapshot says so', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, IMAGE.file], [PARSE, IMAGE]);
  const skill = appSkill(fakePackBundle(fx.appFile, fx.out));
  assert.deepEqual([skill.scan.analysis, skill.scan.partialFiles], ['partial', 2]);
  assert.deepEqual(skill.partial, [PARSE, IMAGE]);
});

test('refused: a partly read file the list does not name, naming it', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, IMAGE.file], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: the scanner could not fully analyse these files, and no reviewed partial entry names them: opaque_content in PARTIAL-opaque_content/);
});

test('refused: an entry naming a file the scanner read in full', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file], [PARSE, { ...PARSE, file: 'SKILL.md', fileHash: fileHash(skillMd('app-skill')) }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: partial entries that name no exception the scanner reported, remove or correct them: static_parse_limit in SKILL\.md/);
});

test('refused: the right file with the wrong reason code', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file], [{ ...PARSE, code: 'opaque_content' }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /no reviewed partial entry names them: static_parse_limit in PARTIAL-static_parse_limit/);
});

test('refused: an entry on a skill the scanner read in full', LIMIT, (t) => {
  const fx = partialApp(t, [], [{ ...PARSE, file: 'SKILL.md', fileHash: fileHash(skillMd('app-skill')) }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /partial entries that name no exception the scanner reported, remove or correct them: static_parse_limit in SKILL\.md/);
});

test('refused: a degraded analyzer that no named file explains', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'LIMITATION'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: the scanner reports limitations no partial file explains: Analyzer static_patterns_prompt_injection status: degraded\./);
});

test('refused: an analysis the scanner could not finish', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'FATAL'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /the scanner could not finish its analysis \(status failed\)/);
});

test('refused: a fatal exception, even when an entry names its file', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'SEVERE'], [PARSE, { ...PARSE, file: 'SEVERE' }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /exceptions a partial-file entry cannot cover: static_parse_limit in SEVERE \(fatal\)/);
});

test('refused: a non-fatal exception that is not partial, such as a skipped file', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'SKIPPED'], [PARSE, { ...PARSE, file: 'SKIPPED' }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /cannot cover: static_parse_limit in SKIPPED \(skipped\)/);
});

test('refused: an exception about the scanner\'s own rule set', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'SCOPED'], [PARSE, { ...PARSE, file: 'SCOPED' }]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /cannot cover: static_parse_limit in SCOPED \(scope rules\)/);
});

test('refused: an analysis that did not succeed, whatever status it reports', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'EXEC-FAILED'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /could not finish its analysis \(status partial\)/);
});

test('refused: the scanner counts more partly read files than it names', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'UNCOUNTED'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /counts 2 files it could not fully read, more than the 1 named/);
});

test('refused: an analysis status the scanner does not document', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'ODD-STATUS'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /could not finish its analysis \(status mystery\)/);
});

test('a named partial file does not lower the score: a skill over the line still fails', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'FLAG-ME'], [PARSE]);
  assert.throws(() => fakePackBundle(fx.appFile, fx.out), /app-skill: failed the scan: score 75/);
});

test('partial and accepted work together', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file, 'FLAG-ME'], [PARSE], { accepted: [{ rule: 'E2', file: 'FLAG-ME', reason: 'A test marker.', fileHash: fileHash('x') }] });
  const skill = appSkill(fakePackBundle(fx.appFile, fx.out));
  assert.deepEqual([skill.scan.score, skill.scan.acceptedHits, skill.scan.partialFiles], [0, 1, 1]);
});

test('the scanner runs without --fail-on-incomplete only for a skill with a partial list', LIMIT, (t) => {
  const fx = partialApp(t, [PARSE.file], [PARSE]);
  const log = join(scratch(t, 'log-'), 'scanner.log');
  buildBundle({ packFile: fx.appFile, version: 'v0.1.0', outDir: fx.out, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean', FAKE_SCANNER_LOG: log } });
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args).filter((a) => a[0] === 'scan');
  assert.ok(!calls.find((a) => a[1].endsWith('skills/app-skill')).includes('--fail-on-incomplete'));
  assert.ok(calls.find((a) => a[1].endsWith('skills/base')).includes('--fail-on-incomplete'));
});

test('a used pack\'s partial list travels with its skill', LIMIT, (t) => {
  const fx = packRepos(t, {
    platformFiles: { 'skills/tools/PARTIAL-static_parse_limit': 'x' },
    platformPack: { version: 2, skills: [
      { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
      { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'], partial: [PARSE] },
      { name: 'extra', kind: 'own', path: 'skills/extra', licence: 'MIT' },
    ] },
  });
  const tools = snapshotOf(fakePackBundle(fx.appFile, fx.out).file).skills.find((s) => s.name === 'tools');
  assert.deepEqual([tools.pack, tools.scan.partialFiles], ['platform', 1]);
});

test('a skill reached twice with different partial lists is refused', LIMIT, (t) => {
  const fx = packRepos(t, { platformPack: { version: 2, skills: [
    { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
    { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'], partial: [PARSE] },
    { name: 'extra', kind: 'own', path: 'skills/extra', licence: 'MIT' },
  ] } });
  const pack = { ...structuredClone(fx.appPack), version: 2 };
  pack.skills.push({ name: 'tools', kind: 'outside', source: fx.platform.url, commit: fx.platformCommit, path: 'skills/tools', licence: 'MIT' });
  fx.writeApp(pack);
  assert.throws(() => resolvePack(fx.appFile, { work: scratch(t, 'work-') }), /skill "tools" is reached twice with different accepted hits or partial files/);
});

const base = () => ({ version: 2, registry: 'https://github.com/acme/app.git', skills: [{ name: 's', kind: 'own', path: 's', licence: 'MIT', partial: [{ ...PARSE }] }] });
const refused = [
  ['at format 1', (p) => { p.version = 1; }, /"partial" needs format version 2/],
  ['an empty list', (p) => { p.skills[0].partial = []; }, /partial must be a non-empty list/],
  ['a file outside the skill folder', (p) => { p.skills[0].partial[0].file = '../x.ts'; }, /file must be a path inside the skill folder/],
  ['a code that is not a reason code', (p) => { p.skills[0].partial[0].code = 'Static Parse'; }, /code must be the scanner's reason code/],
  ['reference_missing, which never makes an analysis partial', (p) => { p.skills[0].partial[0].code = 'reference_missing'; }, /reference_missing never makes an analysis partial/],
  ['no reason', (p) => { p.skills[0].partial[0].reason = ''; }, /reason must say/],
  ['an unknown key', (p) => { p.skills[0].partial[0].line = 3; }, /partial\[0\]: unknown key "line"/],
  ['the same file and code twice', (p) => { p.skills[0].partial.push({ ...PARSE }); }, /names static_parse_limit in PARTIAL-static_parse_limit twice/],
];
for (const [what, fn, message] of refused) {
  test(`refused in the pack: ${what}`, () => {
    const p = base();
    fn(p);
    assert.throws(() => parseManifest(p), message);
  });
}
test('a pack with a partial list loads', () => {
  assert.doesNotThrow(() => parseManifest(base()));
});
