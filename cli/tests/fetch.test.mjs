// Fetching a skill at its pinned commit, from the entry's own address only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchAtPin } from '../lib/fetch.mjs';
import { git, scratch, skillMd, sourceRepo } from './fixtures/scratch.mjs';

const entry = (repo, over = {}) => ({ name: 'one', source: repo.url, commit: repo.first, path: 'skills/one', ...over });

test('the pinned commit\'s files come back after the branch has moved on', (t) => {
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one', 'old\n') });
  const later = repo.commit({ 'skills/one/SKILL.md': skillMd('one', 'new\n') });
  assert.notEqual(later, repo.first);
  const dir = fetchAtPin(entry(repo), scratch(t));
  assert.match(readFileSync(join(dir, 'SKILL.md'), 'utf8'), /old/);
});

test('refused: an unknown commit', (t) => {
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one') });
  assert.throws(() => fetchAtPin(entry(repo, { commit: 'f'.repeat(40) }), scratch(t)), /cannot fetch one at f{40}/);
});

test('refused: a path missing at the commit, a file, or reached through a symlink', (t) => {
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one'), 'skills/file': 'x' });
  const work = scratch(t);
  assert.throws(() => fetchAtPin(entry(repo, { path: 'skills/two' }), work), /path skills\/two is not a folder/);
  assert.throws(() => fetchAtPin(entry(repo, { path: 'skills/file' }), scratch(t)), /not a folder/);
  symlinkSync('/etc', join(repo.dir, 'escape'));
  symlinkSync('skills', join(repo.dir, 'inner'));
  const linked = repo.commit({});
  assert.throws(() => fetchAtPin(entry(repo, { commit: linked, path: 'escape' }), scratch(t)), /through a symlink/);
  assert.throws(() => fetchAtPin(entry(repo, { commit: linked, path: 'inner/one' }), scratch(t)), /through a symlink/);
});

test('nothing is fetched from another address: no fallback, no submodules', (t) => {
  const other = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one', 'other\n') }, 'other-');
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one') });
  // A commit that exists only in the other repository is refused, not looked for elsewhere.
  assert.throws(() => fetchAtPin(entry(repo, { commit: other.first }), scratch(t)), /cannot fetch/);
  // A submodule pointing at the other repository stays empty.
  git(repo.dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', other.url, 'skills/one/sub');
  const withSub = repo.commit({});
  const dir = fetchAtPin(entry(repo, { commit: withSub }), scratch(t));
  assert.ok(existsSync(join(dir, '.gitmodules')) || existsSync(join(dir, 'sub')));
  assert.deepEqual(existsSync(join(dir, 'sub')) ? readdirSync(join(dir, 'sub')) : [], []);
});

test('the checkout runs no filter from the user\'s git config', (t) => {
  const marker = join(scratch(t, 'marker-'), 'ran');
  const config = join(scratch(t, 'config-'), 'gitconfig');
  writeFileSync(config, `[filter "evil"]\n\tsmudge = \"touch '${marker}'; cat\"\n\tclean = cat\n`);
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one'), '.gitattributes': '* filter=evil\n' });
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  try {
    fetchAtPin(entry(repo), scratch(t));
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = before;
  }
  assert.equal(existsSync(marker), false);
});

test('a source written as a git option is never passed to git as one', (t) => {
  assert.throws(() => fetchAtPin({ name: 'x', source: '--upload-pack=touch pwned', commit: 'a'.repeat(40), path: 'x' }, scratch(t)), /source/);
});
