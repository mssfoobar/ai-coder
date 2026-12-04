// The manifest loader: every rule it enforces, with a refused case for each.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSkillName, loadManifest, parseManifest } from '../lib/manifest.mjs';
import { scratch, skillMd, writeFiles } from './fixtures/scratch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COMMIT = 'a'.repeat(40);

const entry = (over = {}) => ({
  name: 'one', kind: 'own', source: 'file:///x', commit: COMMIT,
  path: 'skills/one', licence: 'MIT', hash: '', ...over,
});
const manifest = (skills, over = {}) => ({ version: 1, registry: 'https://github.com/acme/skills.git', skills, ...over });

test('a valid manifest loads', () => {
  const m = parseManifest(manifest([entry(), entry({ name: 'two', kind: 'outside', path: 'a/b/two' })]));
  assert.deepEqual(m.skills.map((s) => s.name), ['one', 'two']);
});

test('the real registry/manifest.json loads', () => {
  const m = loadManifest(join(ROOT, 'registry', 'manifest.json'));
  assert.deepEqual(m.skills.map((s) => s.kind), ['own', 'own', 'own', 'own', 'own', 'own', 'own', 'own', 'own', 'outside', 'outside', 'outside', 'outside']);
});

test('every skill of the kit\'s own is in the registry, so one install brings the whole kit', () => {
  const m = loadManifest(join(ROOT, 'registry', 'manifest.json'));
  const own = readdirSync(join(ROOT, 'agents', 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const listed = m.skills.filter((s) => s.kind === 'own').map((s) => s.name).sort();
  assert.deepEqual(listed, own);
  for (const s of m.skills.filter((x) => x.kind === 'own')) assert.equal(s.path, `agents/skills/${s.name}`, s.name);
});

const refused = [
  ['a short commit', entry({ commit: 'abc1234' }), /full 40-character/],
  ['a branch name as commit', entry({ commit: 'main' }), /full 40-character/],
  ['an upper-case commit', entry({ commit: 'A'.repeat(40) }), /full 40-character/],
  ['a missing licence', entry({ licence: undefined }), /licence/],
  ['an empty licence', entry({ licence: ' ' }), /licence/],
  ['a path with ..', entry({ path: 'skills/../../etc' }), /path/],
  ['a path that is only ..', entry({ path: '..' }), /path/],
  ['an absolute path', entry({ path: '/etc/passwd' }), /path/],
  ['a backslash path', entry({ path: 'skills\\one' }), /path/],
  ['an empty path', entry({ path: '' }), /path/],
  ['an unknown kind', entry({ kind: 'vendored' }), /kind/],
  ['a name with a slash', entry({ name: '../one' }), /name/],
  ['a malformed hash', entry({ hash: 'xyz' }), /hash/],
  ['a missing source', entry({ source: '' }), /source/],
  ['a source that is a git option', entry({ source: '--upload-pack=touch /tmp/x' }), /source/],
];
for (const [what, bad, message] of refused) {
  test(`refused: ${what}`, () => {
    assert.throws(() => parseManifest(manifest([bad])), message);
  });
}

test('refused: a duplicate name', () => {
  assert.throws(() => parseManifest(manifest([entry(), entry({ path: 'other' })])), /duplicate name "one"/);
});

test('refused: an unknown version, no skills, or a registry that is not a GitHub address', () => {
  assert.throws(() => parseManifest(manifest([entry()], { version: 4 })), /version/);
  assert.throws(() => parseManifest(manifest([])), /skills/);
  assert.throws(() => parseManifest(manifest([entry()], { registry: 'https://example.com/x.git' })), /registry/);
});

test('refused: a name that differs from the skill\'s own name', (t) => {
  const dir = scratch(t);
  writeFiles(dir, { 'SKILL.md': skillMd('other') });
  assert.throws(() => checkSkillName(entry(), dir), /"one".*"other"/);
  writeFiles(dir, { 'SKILL.md': skillMd('one') });
  assert.doesNotThrow(() => checkSkillName(entry(), dir));
});

test('refused: a skill folder with no SKILL.md or no name in it', (t) => {
  const dir = scratch(t);
  assert.throws(() => checkSkillName(entry(), dir), /SKILL\.md/);
  writeFiles(dir, { 'SKILL.md': '---\ndescription: x\n---\n' });
  assert.throws(() => checkSkillName(entry(), dir), /name/);
});

test('refused: a SKILL.md that is a symlink, wherever it points', (t) => {
  const outside = scratch(t);
  writeFiles(outside, { 'SKILL.md': skillMd('one') });
  const dir = scratch(t);
  symlinkSync(join(outside, 'SKILL.md'), join(dir, 'SKILL.md'));
  assert.throws(() => checkSkillName(entry(), dir), /not a regular file/);
});

test('a file that is not JSON names the file', (t) => {
  const file = join(scratch(t), 'm.json');
  writeFileSync(file, '{');
  assert.throws(() => loadManifest(file), new RegExp(file.replaceAll('/', '\\/')));
  assert.equal(readFileSync(file, 'utf8'), '{');
});
