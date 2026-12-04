// S1: a pack is a manifest with optional keys, and the loader is strict.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { loadManifest, parseManifest } from '../lib/manifest.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const COMMIT = 'a'.repeat(40);

const fullPack = () => ({
  version: 1,
  name: 'app',
  registry: 'https://github.com/acme/app.git',
  uses: [{ source: 'https://example.invalid/platform.git', commit: COMMIT, path: 'pack.json', skills: ['tools'] }],
  skills: [
    { name: 'mine', kind: 'own', path: 'skills/mine', licence: 'Proprietary' },
    { name: 'pinned', kind: 'own', source: 'https://example.invalid/app.git', commit: COMMIT, path: 'skills/pinned', licence: 'Proprietary', hash: '' },
    { name: 'theirs', kind: 'outside', source: 'https://example.invalid/x.git', commit: COMMIT, path: 'x', licence: 'MIT', hash: '', requires: ['mine'] },
  ],
  prerequisites: [
    { name: 'Go', command: 'go', args: ['version'], minVersion: '1.26.11', install: 'see go.dev' },
    { name: 'Python', anyOf: [{ name: 'Python 3', command: 'python3', args: ['--version'], minVersion: '3.10' }, { name: 'Python', command: 'python', args: ['-V'], minVersion: '3.10.0' }] },
  ],
});

test('a full pack loads: name, uses, own skills with and without pins, prerequisites with anyOf', () => {
  const p = parseManifest(fullPack());
  assert.equal(p.name, 'app');
  assert.deepEqual(p.skills.map((s) => s.name), ['mine', 'pinned', 'theirs']);
});

test('registry/manifest.json loads as a pack', () => {
  assert.deepEqual(loadManifest(join(ROOT, 'registry', 'manifest.json')).skills.map((s) => s.kind), ['own', 'own', 'own', 'own', 'own', 'own', 'own', 'own', 'own', 'outside', 'outside', 'outside', 'outside']);
});

for (const file of ['aoh.pack.json', 'field-manager.pack.json']) {
  test(`the draft pack ${file} loads`, () => {
    const p = loadManifest(join(ROOT, 'cli', 'tests', 'packs', file));
    assert.ok(p.skills.length > 0 && p.prerequisites.length > 0);
  });
}

test('a pack with uses may have an empty skills list', () => {
  assert.doesNotThrow(() => parseManifest({ ...fullPack(), skills: [] }));
});

const v2 = () => ({ ...fullPack(), version: 2 });
const ACCEPTED = { rule: 'PE3', file: 'references/auth.md', reason: 'Names the SDK\'s token type; no privilege change.', fileHash: 'a'.repeat(64) };

test('format 2 loads accepted hits and a version pattern; format 1 refuses both by name', () => {
  const p = v2();
  p.skills[0].accepted = [{ ...ACCEPTED, message: 'access token' }, { ...ACCEPTED, message: 'bearer' }, { ...ACCEPTED, rule: 'E1' }];
  p.prerequisites[0].versionPattern = 'go(\\d+\\.\\d+(?:\\.\\d+)?)';
  assert.doesNotThrow(() => parseManifest(p));
  assert.throws(() => parseManifest({ ...p, version: 1 }), /skills\[0\] \(mine\): "accepted" needs format version 2/);
  const tool = fullPack();
  tool.prerequisites[0].versionPattern = 'go(\\d+\\.\\d+)';
  assert.throws(() => parseManifest(tool), /prerequisites\[0\] \(Go\): "versionPattern" needs format version 2/);
});

test('refused: a format version that is not 1, 2 or 3', () => {
  assert.throws(() => parseManifest({ ...fullPack(), version: 4 }), /version: must be one of 1, 2, 3/);
  assert.throws(() => parseManifest({ ...fullPack(), version: '2' }), /version: must be one of 1, 2, 3/);
});

const badV2 = [
  ['an accepted list that is empty', (p) => { p.skills[0].accepted = []; }, /accepted must be a non-empty list/],
  ['an accepted rule that is not a rule id', (p) => { p.skills[0].accepted = [{ ...ACCEPTED, rule: '*' }]; }, /rule must be a scanner rule id/],
  ['an accepted file outside the skill folder', (p) => { p.skills[0].accepted = [{ ...ACCEPTED, file: '../x.md' }]; }, /file must be a path inside the skill folder/],
  ['an accepted entry with no reason', (p) => { p.skills[0].accepted = [{ ...ACCEPTED, reason: ' ' }]; }, /reason must say/],
  ['an accepted entry with an unknown key', (p) => { p.skills[0].accepted = [{ ...ACCEPTED, path: 'x' }]; }, /accepted\[0\]: unknown key "path"/],
  ['an accepted message over two lines', (p) => { p.skills[0].accepted = [{ ...ACCEPTED, message: 'a\nb' }]; }, /message must be one line/],
  ['the same accepted entry twice', (p) => { p.skills[0].accepted = [ACCEPTED, { ...ACCEPTED }]; }, /accepts PE3 in references\/auth\.md twice/],
  ['two accepted entries whose files differ only in case', (p) => { p.skills[0].accepted = [ACCEPTED, { ...ACCEPTED, file: 'References/Auth.md' }]; }, /accepts PE3 in References\/Auth\.md twice/],
  ['an entry with a message beside one without, on the same rule and file', (p) => { p.skills[0].accepted = [ACCEPTED, { ...ACCEPTED, message: 'access token' }]; }, /overlaps another entry for PE3 in references\/auth\.md/],
  ['a version pattern with no version group', (p) => { p.prerequisites[0].versionPattern = 'go\\d+'; }, /must be literal text followed by one of/],
  ['a version pattern with two groups', (p) => { p.prerequisites[0].versionPattern = '(go)(\\d+\\.\\d+)'; }, /must be literal text followed by one of/],
  ['a version pattern whose text is not literal', (p) => { p.prerequisites[0].versionPattern = 'go.+(\\d+\\.\\d+)'; }, /must be literal text followed by one of/],
  ['a version pattern that could backtrack for minutes', (p) => { p.prerequisites[0].versionPattern = '^((?:[\\s\\S])*)*@'; }, /must be literal text followed by one of/],
  ['a version pattern over 200 characters', (p) => { p.prerequisites[0].versionPattern = `${'a'.repeat(200)}(\\d+\\.\\d+)`; }, /at most 200 characters/],
];
for (const [what, fn, message] of badV2) {
  test(`refused at format 2: ${what}`, () => {
    const p = v2();
    fn(p);
    assert.throws(() => parseManifest(p), message);
  });
}

const change = (fn) => {
  const p = fullPack();
  fn(p);
  return p;
};

const refused = [
  ['an unknown top-level key: mirror', (p) => { p.mirror = { npm: [] }; }, /top level: unknown key "mirror"/],
  ['an unknown top-level key: template', (p) => { p.template = 'x'; }, /top level: unknown key "template"/],
  ['an unknown key in a skill entry', (p) => { p.skills[0].mirror = true; }, /skills\[0\] \(mine\): unknown key "mirror"/],
  ['an unknown key in a uses entry', (p) => { p.uses[0].ref = 'main'; }, /uses\[0\]: unknown key "ref"/],
  ['an unknown key in a prerequisite', (p) => { p.prerequisites[0].shell = true; }, /prerequisites\[0\] \(Go\): unknown key "shell"/],
  ['an unknown key in an anyOf member', (p) => { p.prerequisites[1].anyOf[0].env = {}; }, /anyOf\[0\]: unknown key "env"/],
  ['an unknown key beside anyOf', (p) => { p.prerequisites[1].command = 'python'; }, /unknown key "command"/],
  ['a snapshot key in a pack: tag', (p) => { p.tag = 'v1.0.0'; }, /unknown key "tag"/],
  ['a snapshot key in a skill entry: pack', (p) => { p.skills[0].pack = 'x'; }, /unknown key "pack"/],
  ['kind aoh', (p) => { p.skills[0].kind = 'aoh'; }, /kind must be one of own, outside/],
  ['kind generic', (p) => { p.skills[0].kind = 'generic'; }, /kind must be one of own, outside/],
  ['an own entry with source and no commit', (p) => { p.skills[0].source = 'https://example.invalid/app.git'; }, /both source and commit, or neither/],
  ['an own entry with commit and no source', (p) => { p.skills[0].commit = COMMIT; }, /both source and commit, or neither/],
  ['an outside entry with no pin', (p) => { delete p.skills[2].source; delete p.skills[2].commit; }, /source must be a git address/],
  ['an outside entry with a source and no commit', (p) => { delete p.skills[2].commit; }, /commit must be a full/],
  ['skills and uses both empty', (p) => { p.skills = []; p.uses = []; }, /skills: must be a non-empty list, unless uses/],
  ['skills empty, uses left out', (p) => { p.skills = []; delete p.uses; }, /skills: must be a non-empty list/],
  ['a uses entry with a short commit', (p) => { p.uses[0].commit = 'abc1234'; }, /uses\[0\]: commit must be a full/],
  ['a uses entry with a branch for its commit', (p) => { p.uses[0].commit = 'main'; }, /uses\[0\]: commit must be a full/],
  ['a uses entry with an empty skills list', (p) => { p.uses[0].skills = []; }, /uses\[0\]: skills must name at least one skill/],
  ['a uses entry whose path leaves the repository', (p) => { p.uses[0].path = '../x/pack.json'; }, /uses\[0\]: path/],
  ['a uses entry whose source is a git option', (p) => { p.uses[0].source = '--upload-pack=touch /tmp/x'; }, /uses\[0\]: source/],
  ['uses that is not a list', (p) => { p.uses = {}; }, /uses: must be a list/],
  ['a pack name with a slash', (p) => { p.name = '../app'; }, /name: must be/],
  ['a command holding a slash', (p) => { p.prerequisites[0].command = '/bin/go'; }, /command must be a bare program name/],
  ['a command holding a space', (p) => { p.prerequisites[0].command = 'go version'; }, /command must be a bare program name/],
  ['a command holding a semicolon', (p) => { p.prerequisites[0].command = 'go;id'; }, /command must be a bare program name/],
  ['args that are not strings', (p) => { p.prerequisites[0].args = [1]; }, /args must be exactly one of/],
  ['args left out (make with no argument runs its default target)', (p) => { delete p.prerequisites[0].args; }, /args must be exactly one of/],
  ['args that run code: python3 -c', (p) => { p.prerequisites[0].args = ['-c', 'import os']; }, /args must be exactly one of/],
  ['args that are not a version question: install', (p) => { p.prerequisites[0].args = ['install']; }, /args must be exactly one of/],
  ['two version arguments', (p) => { p.prerequisites[0].args = ['--version', '--version']; }, /args must be exactly one of/],
  ['a minVersion that is not N.N or N.N.N', (p) => { p.prerequisites[0].minVersion = 'latest'; }, /minVersion/],
  ['an empty anyOf', (p) => { p.prerequisites[1].anyOf = []; }, /anyOf must be a non-empty list/],
];
for (const [what, fn, message] of refused) {
  test(`refused: ${what}`, () => {
    assert.throws(() => parseManifest(change(fn)), message);
  });
}

test('a snapshot holds pinned skills only and no uses', () => {
  const snap = { version: 1, registry: 'https://github.com/acme/app.git', tag: 'v1.0.0', commit: COMMIT, builtBy: 'aikit 0.0.0', skills: [{ name: 'a', kind: 'own', source: 'file:///x', commit: COMMIT, path: 'a', licence: 'MIT', at: 'skills/own/a', pack: 'app', scan: {} }] };
  assert.doesNotThrow(() => parseManifest(snap, { snapshot: true }));
  assert.throws(() => parseManifest({ ...snap, uses: [] }, { snapshot: true }), /uses: a snapshot holds resolved skills only/);
  const unpinned = structuredClone(snap);
  delete unpinned.skills[0].source;
  delete unpinned.skills[0].commit;
  assert.throws(() => parseManifest(unpinned, { snapshot: true }), /source must be a git address/);
});
