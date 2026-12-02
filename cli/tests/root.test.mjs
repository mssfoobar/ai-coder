// A skill at its repository's root (`path` "."), taken as a list of files
// (`files`, format version 3). Only the listed files are fetched, hashed,
// scanned, bundled and installed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchAtPin } from '../lib/fetch.mjs';
import { skillHash } from '../lib/hash.mjs';
import { importBundle } from '../lib/import.mjs';
import { installPack } from '../lib/install.mjs';
import { parseManifest } from '../lib/manifest.mjs';
import { resolvePack } from '../lib/resolve.mjs';
import { listReviews } from '../lib/reviews.mjs';
import { readTar } from '../lib/tar.mjs';
import { FAKE_SCANNER, fakeBundle, fakePackBundle, fileHash, fixtureManifest, json, packRepo } from './fixtures/registry.mjs';
import { git, GIT_ENV, scratch, skillMd, sourceRepo, writeFiles } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const COMMIT = 'a'.repeat(40);
const REGISTRY = 'https://github.com/acme/skills.git';

// ---- the manifest ----

// Through JSON, as a pack file is read: a key set to undefined is left out.
const rootEntry = (over = {}) => JSON.parse(JSON.stringify({
  name: 'humanizer', kind: 'outside', source: 'https://github.com/blader/humanizer.git', commit: COMMIT,
  path: '.', files: ['SKILL.md', 'LICENSE'], licence: 'MIT', hash: '', ...over,
}));
const v3 = (skills, over = {}) => ({ version: 3, registry: REGISTRY, skills, ...over });

test('a version 3 pack loads a skill at its repository root with its files', () => {
  const p = parseManifest(v3([rootEntry({ files: ['SKILL.md', 'LICENSE', 'references/style.md'] })]));
  assert.deepEqual(p.skills[0].files, ['SKILL.md', 'LICENSE', 'references/style.md']);
});

test('version 3 allows every version 2 key', () => {
  const p = v3([rootEntry({ accepted: [{ rule: 'PE3', file: 'SKILL.md', reason: 'Reviewed.', fileHash: 'b'.repeat(64) }] })], {
    prerequisites: [{ name: 'Go', command: 'go', args: ['version'], minVersion: '1.22', versionPattern: 'go(\\d+\\.\\d+)' }],
  });
  assert.doesNotThrow(() => parseManifest(p));
});

test('files in a version 1 or 2 pack is refused, naming the key and version 3; a version 2 key still names version 2', () => {
  for (const version of [1, 2]) {
    assert.throws(() => parseManifest(v3([rootEntry()], { version })), /skills\[0\] \(humanizer\): "files" needs format version 3 \("version": 3\)/);
  }
  const accepted = [{ rule: 'PE3', file: 'SKILL.md', reason: 'Reviewed.', fileHash: 'b'.repeat(64) }];
  assert.throws(() => parseManifest(v3([rootEntry({ path: 'x', files: undefined, accepted })], { version: 1 })), /"accepted" needs format version 2 \("version": 2\)/);
});

test('a bundle snapshot of version 3 loads a root skill with its files', () => {
  const snap = v3([{ ...rootEntry(), at: 'skills/outside/humanizer', scan: {}, pack: 'p' }], { tag: 'v0.1.0', commit: COMMIT, builtBy: 'aikit 0.0.0' });
  assert.deepEqual(parseManifest(snap, { snapshot: true }).skills[0].files, ['SKILL.md', 'LICENSE']);
});

const refusedEntries = [
  ['the root with no files', rootEntry({ files: undefined }), /skills\[0\] \(humanizer\): path "\." \(the repository root\) needs files/],
  ['files with a folder path', rootEntry({ path: 'skills/humanizer' }), /skills\[0\] \(humanizer\): files is allowed only with path "\." \(the repository root\); a folder is taken whole/],
  ['files that is not a list', rootEntry({ files: 'SKILL.md' }), /files must be a non-empty list of file paths/],
  ['an empty files list', rootEntry({ files: [] }), /files must be a non-empty list of file paths/],
  ['files without SKILL.md', rootEntry({ files: ['LICENSE'] }), /files must list SKILL\.md/],
  ['skill.md in place of SKILL.md', rootEntry({ files: ['skill.md', 'LICENSE'] }), /files must list SKILL\.md/],
  ['a file twice', rootEntry({ files: ['SKILL.md', 'LICENSE', 'LICENSE'] }), /files\[2\]: LICENSE is listed twice/],
  ['two files that differ only in letter case', rootEntry({ files: ['SKILL.md', 'LICENSE', 'License'] }), /files\[2\]: License and LICENSE differ only in letter case/],
  ['a file that leaves the repository', rootEntry({ files: ['SKILL.md', '../secret'] }), /files\[1\]: must be a relative path/],
  ['an absolute file path', rootEntry({ files: ['SKILL.md', '/etc/passwd'] }), /files\[1\]: must be a relative path/],
  ['a file path with a "." part', rootEntry({ files: ['SKILL.md', './LICENSE'] }), /files\[1\]: must be a relative path/],
  ['a file path that is not text', rootEntry({ files: ['SKILL.md', 3] }), /files\[1\]: must be a relative path/],
  ['a metadata.json', rootEntry({ files: ['SKILL.md', 'metadata.json'] }), /files\[1\]: metadata\.json: the skill hash never covers it/],
  ['a metadata.json in a folder', rootEntry({ files: ['SKILL.md', 'docs/metadata.json'] }), /files\[1\]: docs\/metadata\.json: the skill hash never covers it/],
  ['a file under .git', rootEntry({ files: ['SKILL.md', '.git/config'] }), /files\[1\]: \.git\/config: the skill hash never covers it/],
  ['a file under __pycache__', rootEntry({ files: ['SKILL.md', 'scripts/__pycache__/x.pyc'] }), /the skill hash never covers it/],
  ['a file under __pypackages__', rootEntry({ files: ['SKILL.md', '__pypackages__/x.py'] }), /the skill hash never covers it/],
  ['two files whose folders differ only in letter case', rootEntry({ files: ['SKILL.md', 'Docs/a.md', 'docs/b.md'] }), /files\[2\]: docs and Docs differ only in letter case or Unicode form/],
  ['the NFC and NFD spellings of one name', rootEntry({ files: ['SKILL.md', 'caf\u00e9.md', 'cafe\u0301.md'] }), /files\[2\]: cafe\u0301\.md and caf\u00e9\.md differ only in letter case or Unicode form/],
  ['a folder named .git in another letter case', rootEntry({ files: ['SKILL.md', '.GIT/config'] }), /files\[1\]: \.GIT\/config: a part named \.git, in any letter case or in a spelling some disk reads as \.git, is git's own folder there/],
  ['a file named .git in another letter case', rootEntry({ files: ['SKILL.md', 'docs/.Git'] }), /files\[1\]: docs\/\.Git: a part named \.git/],
  // Names git itself refuses to check out, because some disks read them as .git.
  ['a .git spelt with a zero-width character', rootEntry({ files: ['SKILL.md', '.g\u200cit/config'] }), /files\[1\]: .*a part named \.git/],
  ['a .git behind a byte order mark', rootEntry({ files: ['SKILL.md', '\ufeff.git/config'] }), /files\[1\]: .*a part named \.git/],
  ['a .git with a trailing dot', rootEntry({ files: ['SKILL.md', '.git./config'] }), /files\[1\]: .*a part named \.git/],
  ['a .git with a trailing space', rootEntry({ files: ['SKILL.md', '.git /config'] }), /files\[1\]: .*a part named \.git/],
  ['the short name Windows gives .git', rootEntry({ files: ['SKILL.md', 'GIT~1/config'] }), /files\[1\]: .*a part named \.git/],
  ['a file path holding a NUL', rootEntry({ files: ['SKILL.md', 'LICENSE\u0000x'] }), /files\[1\]: must be a relative path/],
  ['an own skill with no pin at the root', rootEntry({ kind: 'own', source: undefined, commit: undefined }), /skills\[0\] \(humanizer\): a skill at the repository root \(path "\."\) must be pinned: give it source and commit/],
];
for (const [what, bad, message] of refusedEntries) {
  test(`refused: ${what}`, () => {
    assert.throws(() => parseManifest(v3([bad])), message);
  });
}

test('a file named like an excluded folder, but not under one, is allowed', () => {
  assert.doesNotThrow(() => parseManifest(v3([rootEntry({ files: ['SKILL.md', '__pycache__', 'docs/.git-notes'] })])));
});

test('refused: a used pack file at "."', () => {
  const pack = v3([rootEntry()], { uses: [{ source: 'https://example.invalid/p.git', commit: COMMIT, path: '.' }] });
  assert.throws(() => parseManifest(pack), /uses\[0\]: path must be relative/);
});

// ---- fetching ----

// A repository shaped like github.com/blader/humanizer: the skill's own file
// and licence at the root, beside files that are not the skill.
const HUMANIZER = {
  'SKILL.md': skillMd('humanizer'),
  LICENSE: 'MIT License\n\nCopyright (c) humanizer authors\n',
  'README.md': '# humanizer\n',
  'scripts/install.sh': '#!/bin/sh\necho install\n',
  '.github/workflows/ci.yml': 'on: push\n',
  'references/style.md': 'style notes\r\nkept as written\r\n',
};
const FILES = ['SKILL.md', 'LICENSE', 'references/style.md'];

function humanizerRepo(t, more = {}) {
  const repo = sourceRepo(t, { ...HUMANIZER, ...more }, 'humanizer-');
  chmodSync(join(repo.dir, 'scripts/install.sh'), 0o755);
  repo.first = repo.commit({}, 'exec bit');
  return repo;
}
const fetchEntry = (repo, over = {}) => ({ name: 'humanizer', source: repo.url, commit: repo.first, path: '.', files: FILES, ...over });

// Every file under a folder, by its path inside it.
function filesIn(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`])).sort();
}

test('fetching a root skill gives a folder holding exactly the listed files, as written', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const dir = fetchAtPin(fetchEntry(repo, { files: [...FILES, 'scripts/install.sh'] }), scratch(t));
  assert.deepEqual(filesIn(dir), ['LICENSE', 'SKILL.md', 'references/style.md', 'scripts/install.sh']);
  assert.ok(readFileSync(join(dir, 'references/style.md')).equals(Buffer.from(HUMANIZER['references/style.md'])));
  assert.ok(statSync(join(dir, 'scripts/install.sh')).mode & 0o100, 'the executable bit is kept');
  assert.equal(statSync(join(dir, 'SKILL.md')).mode & 0o111, 0);
  const plain = fetchAtPin(fetchEntry(repo), scratch(t));
  assert.deepEqual(filesIn(plain), ['LICENSE', 'SKILL.md', 'references/style.md']);
  assert.equal(existsSync(join(plain, 'README.md')), false);
  assert.equal(existsSync(join(plain, 'scripts')), false);
});

test('refused: a listed file missing at the commit, or a listed path that is a folder', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', 'NOTES.md'] }), scratch(t)), new RegExp(`humanizer: listed file NOTES\\.md does not exist at ${repo.first}`));
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', 'references'] }), scratch(t)), new RegExp(`humanizer: listed file references is not a regular file at ${repo.first}`));
});

// Puts entries straight into the index and commits them, so the commit holds
// exactly these paths and modes whatever the disk: two names that differ only
// in case, a link, a submodule. Nothing is written as a file.
const blob = (repo, content) => execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo.dir, env: GIT_ENV, input: content, encoding: 'utf8' }).trim();
function commitIndex(repo, entries) {
  for (const [mode, object, path] of entries) git(repo.dir, 'update-index', '--add', '--cacheinfo', `${mode},${object},${path}`);
  git(repo.dir, 'commit', '-q', '-m', 'index');
  return git(repo.dir, 'rev-parse', 'HEAD');
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const refusal = (file, what, commit) => new RegExp(`humanizer: listed file ${escape(file)} ${what} at ${commit}`);

test('refused: a listed file that is a symbolic link; a path under a linked folder does not exist', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const linked = commitIndex(repo, [
    ['120000', blob(repo, '/etc/hosts'), 'HOSTS'],
    ['120000', blob(repo, 'README.md'), 'NOTES.md'],
    ['120000', blob(repo, 'references'), 'refs'],
  ]);
  for (const file of ['HOSTS', 'NOTES.md']) {
    assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: linked, files: ['SKILL.md', file] }), scratch(t)), refusal(file, 'is a symbolic link', linked), file);
  }
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: linked, files: ['SKILL.md', 'refs/style.md'] }), scratch(t)), refusal('refs/style.md', 'does not exist', linked));
});

test('refused: a listed path that is a submodule', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const withSub = commitIndex(repo, [['160000', repo.first, 'vendor/sub']]);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: withSub, files: ['SKILL.md', 'vendor/sub'] }), scratch(t)), refusal('vendor/sub', 'is a submodule', withSub));
});

// Fails before the fix only on a disk that ignores case (macOS by default),
// where the checkout writes one file for both names; on Linux it passes either way.
test('a commit holding SKILL.md and skill.md gives the bytes of SKILL.md', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const both = commitIndex(repo, [['100644', blob(repo, skillMd('humanizer', '# the other spelling\n')), 'skill.md']]);
  const dir = fetchAtPin(fetchEntry(repo, { commit: both }), scratch(t));
  assert.equal(readFileSync(join(dir, 'SKILL.md'), 'utf8'), HUMANIZER['SKILL.md']);
  assert.deepEqual(filesIn(dir), ['LICENSE', 'SKILL.md', 'references/style.md']);
});

// Fails before the fix only on a disk that ignores case, where License opens
// LICENSE; on Linux it passes either way.
test('refused: a listed name that differs from the committed one only in letter case', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', 'License'] }), scratch(t)), refusal('License', 'does not exist', repo.first));
});

test('an unlisted .gitattributes cannot change the taken bytes: they are the blobs', LIMIT, (t) => {
  const repo = humanizerRepo(t, { 'notes/lf.md': 'one\ntwo\n', 'notes/utf8.md': 'caf\u00e9\n' });
  const attributes = 'notes/lf.md eol=crlf\nnotes/utf8.md working-tree-encoding=UTF-16LE\n';
  const pinned = commitIndex(repo, [['100644', blob(repo, attributes), '.gitattributes']]);
  const dir = fetchAtPin(fetchEntry(repo, { commit: pinned, files: ['SKILL.md', 'notes/lf.md', 'notes/utf8.md'] }), scratch(t));
  assert.ok(readFileSync(join(dir, 'notes/lf.md')).equals(Buffer.from('one\ntwo\n')));
  assert.ok(readFileSync(join(dir, 'notes/utf8.md')).equals(Buffer.from('caf\u00e9\n')));
});

// Fails before the fix only on a disk that ignores case, where .GIT/config
// opened the work repository's own .git/config; on Linux it passes either way.
test('refused: a listed .GIT/config, which the loader would refuse, reaching the fetch directly', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', '.GIT/config'] }), scratch(t)), /humanizer: listed file "\.GIT\/config" must be a path inside the repository, outside any \.git folder/);
});

test('refused: a listed .GIT/config even when a crafted commit holds one', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const config = blob(repo, '[core]\n\tfsmonitor = touch pwned\n');
  const inner = execFileSync('git', ['mktree'], { cwd: repo.dir, env: GIT_ENV, input: `100644 blob ${config}\tconfig\n`, encoding: 'utf8' }).trim();
  const top = execFileSync('git', ['mktree'], { cwd: repo.dir, env: GIT_ENV, input: `040000 tree ${inner}\t.GIT\n100644 blob ${blob(repo, HUMANIZER['SKILL.md'])}\tSKILL.md\n`, encoding: 'utf8' }).trim();
  const crafted = git(repo.dir, 'commit-tree', top, '-m', 'crafted');
  assert.match(git(repo.dir, 'ls-tree', '-r', crafted), /\.GIT\/config/);
  // git's object check refuses the commit as it arrives, whatever is listed.
  for (const files of [['SKILL.md', '.GIT/config'], ['SKILL.md']]) assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: crafted, files }), scratch(t)), fetchRefusal(crafted, 'hasDotgit'));
  // With that check switched off in the developer's own config, the listed name is still refused, and only listed files are taken.
  gitConfig(t, { 'fetch.fsck.hasDotgit': 'ignore' });
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: crafted, files: ['SKILL.md', '.GIT/config'] }), scratch(t)), /listed file "\.GIT\/config" must be a path inside the repository, outside any \.git folder/);
  assert.deepEqual(filesIn(fetchAtPin(fetchEntry(repo, { commit: crafted, files: ['SKILL.md'] }), scratch(t))), ['SKILL.md']);
});

test('refused: a listed path under a file, with the usual message and no temporary path', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(
    () => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', 'LICENSE/x'] }), scratch(t)),
    (error) => refusal('LICENSE/x', 'does not exist', repo.first).test(error.message) && !error.message.includes(realpathSync(tmpdir())) && !/ENOTDIR/.test(error.message),
  );
});

test('a listed name holding a tab or a letter outside ASCII is taken as written', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const odd = commitIndex(repo, [['100644', blob(repo, 'tab\n'), 'notes/a\tb.md'], ['100644', blob(repo, 'accent\n'), 'notes/café.md']]);
  const dir = fetchAtPin(fetchEntry(repo, { commit: odd, files: ['SKILL.md', 'notes/a\tb.md', 'notes/café.md'] }), scratch(t));
  assert.equal(readFileSync(join(dir, 'notes/a\tb.md'), 'utf8'), 'tab\n');
  assert.equal(readFileSync(join(dir, 'notes/café.md'), 'utf8'), 'accent\n');
});

// True when the disk under the scratch folders takes A and a for one name.
function ignoresCase(t) {
  const dir = scratch(t, 'case-');
  writeFileSync(join(dir, 'A'), '');
  return existsSync(join(dir, 'a'));
}

// The fetch's own check, for a list that never passed the loader (which
// refuses these lists first). Where the disk ignores case (macOS by default)
// the names land as one and are refused; on Linux both are taken.
test('listed names that land as one name on this disk are refused', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const pinned = commitIndex(repo, [
    ['100644', blob(repo, 'a\n'), 'Docs/a.md'], ['100644', blob(repo, 'b\n'), 'docs/b.md'],
    ['100644', blob(repo, 'A\n'), 'A'], ['100644', blob(repo, 'ab\n'), 'a/b'],
  ]);
  const take = (files) => () => fetchAtPin(fetchEntry(repo, { commit: pinned, files: ['SKILL.md', ...files] }), scratch(t));
  if (ignoresCase(t)) {
    assert.throws(take(['Docs/a.md', 'docs/b.md']), /humanizer: the taken files differ from files on this disk \(two listed names may be one name here\): docs\/b\.md is missing; Docs\/b\.md is not listed/);
    assert.throws(take(['A', 'a/b']), /humanizer: listed file a\/b cannot be written beside the other listed files \(E[A-Z]+\): two of them may be one name on this disk/);
  } else {
    assert.doesNotThrow(take(['Docs/a.md', 'docs/b.md']));
    assert.doesNotThrow(take(['A', 'a/b']));
  }
});

test('a listed name holding glob characters is matched as written', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', 'LICENS?'] }), scratch(t)), refusal('LICENS?', 'does not exist', repo.first));
});

// git reads a pathspec that starts with ":" as magic unless it is told to take
// pathspecs literally: ":/LICENSE" would otherwise find LICENSE. The comparison
// of the returned path with the listed one refuses it too.
test('a listed name holding pathspec magic is matched as written', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  for (const file of [':/LICENSE', ':(icase)license']) {
    assert.throws(() => fetchAtPin(fetchEntry(repo, { files: ['SKILL.md', file] }), scratch(t)), refusal(file, 'does not exist', repo.first));
  }
});

// Fetches check every object (fetch.fsckObjects), so a crafted commit is refused
// as it arrives. `gitConfig` sets the developer's own git config for one test,
// to switch one named check off and reach the refusal behind it.
function fetchRefusal(commit, why) {
  return new RegExp(`cannot fetch humanizer at ${commit} from .*${why}`, 's');
}
function gitConfig(t, settings) {
  const pairs = Object.entries(settings);
  const values = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([key, value], i) => Object.assign(values, { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value }));
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

// A tree object as raw bytes, so it can hold what git's own commands refuse to
// write: one name twice, or an entry whose object is not what its mode says.
function rawTree(repo, entries) {
  const bytes = Buffer.concat(entries.map(([mode, name, object]) => Buffer.concat([Buffer.from(`${mode} ${name}\0`, 'utf8'), Buffer.from(object, 'hex')])));
  return execFileSync('git', ['hash-object', '-w', '-t', 'tree', '--literally', '--stdin'], { cwd: repo.dir, env: GIT_ENV, input: bytes, encoding: 'utf8' }).trim();
}

test('refused: a commit whose tree holds a listed name twice', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const tree = rawTree(repo, [['100644', 'SKILL.md', blob(repo, HUMANIZER['SKILL.md'])], ['100644', 'SKILL.md', blob(repo, skillMd('humanizer', '# the second entry\n'))]]);
  const twice = git(repo.dir, 'commit-tree', tree, '-m', 'twice');
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: twice, files: ['SKILL.md'] }), scratch(t)), fetchRefusal(twice, 'duplicateEntries'));
  gitConfig(t, { 'fetch.fsck.duplicateEntries': 'ignore' });
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: twice, files: ['SKILL.md'] }), scratch(t)), refusal('SKILL.md', 'does not exist', twice));
});

// git would print such an entry as a blob and `cat-file blob` would follow the
// tag to its target, so the bytes taken would not be the listed path's blob.
test('refused: a listed path whose object is a tag, not a blob', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  git(repo.dir, 'tag', '-a', '-m', 'a tag of a blob', 'blob-tag', blob(repo, skillMd('humanizer', '# behind a tag\n')));
  const tag = git(repo.dir, 'rev-parse', 'refs/tags/blob-tag');
  const tree = rawTree(repo, [['100644', 'SKILL.md', tag]]);
  const tagged = git(repo.dir, 'commit-tree', tree, '-m', 'tagged');
  // git's object check refuses it as it arrives, and no setting switches that off.
  // The check in the fetch code stays for a git that lets it through.
  assert.throws(() => fetchAtPin(fetchEntry(repo, { commit: tagged, files: ['SKILL.md'] }), scratch(t)), fetchRefusal(tagged, 'not a tag'));
});

// On macOS git recomposes a path argument (NFD to NFC) unless told not to, so
// without that the decomposed spelling could never be taken, and only the
// comparison of paths kept it from being given the other spelling's bytes. On
// Linux this passes either way.
test('a commit holding both Unicode spellings of a name gives each its own bytes', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const nfc = 'caf\u00e9.md';
  const nfd = 'cafe\u0301.md';
  const tree = rawTree(repo, [['100644', 'SKILL.md', blob(repo, HUMANIZER['SKILL.md'])], ['100644', nfd, blob(repo, 'decomposed\n')], ['100644', nfc, blob(repo, 'composed\n')]]);
  const both = git(repo.dir, 'commit-tree', tree, '-m', 'both spellings');
  for (const [name, content] of [[nfc, 'composed\n'], [nfd, 'decomposed\n']]) {
    const dir = fetchAtPin(fetchEntry(repo, { commit: both, files: ['SKILL.md', name] }), scratch(t));
    assert.equal(readFileSync(join(dir, name), 'utf8'), content);
  }
});

test('refused: "." with no files, reaching the fetch directly', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  assert.throws(() => fetchAtPin(fetchEntry(repo, { files: undefined }), scratch(t)), /humanizer: path "\." \(the repository root\) needs files/);
});

// ---- bundling ----

function rootPack(t, repo, { files = FILES, kind = 'outside', extra = {} } = {}) {
  const pack = v3([{ name: 'humanizer', kind, source: repo.url, commit: repo.first, path: '.', files, licence: 'MIT', hash: '', ...extra }]);
  const file = join(scratch(t, 'pack-'), 'pack.json');
  const write = (data = pack) => writeFileSync(file, json(data));
  write();
  return { pack, file, write, out: scratch(t, 'out-') };
}
const entriesOf = (file) => Object.fromEntries(readTar(readFileSync(file)).map((e) => [e.name, e.data]));

function treeOf(t, bundleFile, tag = 'v0.1.0') {
  const dir = scratch(t, 'clone-');
  writeFiles(dir, { 'repo.bundle': entriesOf(bundleFile)['repo.bundle'] });
  git(dir, 'clone', '-q', '--branch', tag, join(dir, 'repo.bundle'), 'repo');
  return join(dir, 'repo');
}

test('a root skill bundles: the tree holds the listed files and the licence only, hashed as those files alone', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const fx = rootPack(t, repo);
  const { file, snapshot } = fakePackBundle(fx.file, fx.out);
  const tree = treeOf(t, file);
  assert.deepEqual(filesIn(tree).filter((f) => !f.startsWith('.git/')), ['licences/humanizer.txt', 'skills/outside/humanizer/LICENSE', 'skills/outside/humanizer/SKILL.md', 'skills/outside/humanizer/references/style.md']);
  const alone = scratch(t, 'alone-');
  writeFiles(alone, Object.fromEntries(FILES.map((f) => [f, HUMANIZER[f]])));
  assert.equal(snapshot.skills[0].hash, skillHash(alone));
  assert.equal(snapshot.version, 3);
  assert.deepEqual([snapshot.skills[0].path, snapshot.skills[0].files], ['.', FILES]);
  assert.match(entriesOf(file)['licences/humanizer.txt'].toString(), /MIT License/);
});

test('a bundle with no root skill keeps snapshot version 2, so an older aikit still reads it', LIMIT, (t) => {
  const fx = fixtureManifest(t);
  assert.equal(fakeBundle(t, fx).snapshot.version, 2);
});

test('a root file that is not listed is never scanned; the same content in a listed file is', LIMIT, (t) => {
  const repo = humanizerRepo(t, { 'FLAG-ME': '1' });
  const fx = rootPack(t, repo);
  assert.doesNotThrow(() => fakePackBundle(fx.file, fx.out));
  const listed = rootPack(t, repo, { files: [...FILES, 'FLAG-ME'] });
  assert.throws(() => fakePackBundle(listed.file, listed.out), /humanizer: failed the scan/);
});

test('an outside root skill whose files hold no licence file is refused, though the root has one', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const fx = rootPack(t, repo, { files: ['SKILL.md'] });
  assert.throws(() => fakePackBundle(fx.file, fx.out), /humanizer: an outside skill must carry its licence file \(a skill at the repository root must list it in files\)/);
  // An own root skill bundles, recording that it carries none.
  const own = rootPack(t, repo, { files: ['SKILL.md'], kind: 'own' });
  assert.match(entriesOf(fakePackBundle(own.file, own.out).file)['licences/humanizer.txt'].toString(), /No licence file/);
});

test('the air-gap import takes a bundle with a root skill', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const fx = rootPack(t, repo);
  const { file, snapshot } = fakePackBundle(fx.file, fx.out);
  const site = scratch(t, 'site-');
  git(site, 'init', '-q', '--bare', 'skills.git');
  const out = importBundle({ file, to: `file://${join(site, 'skills.git')}` });
  assert.equal(out.snapshot.skills[0].hash, snapshot.skills[0].hash);
  assert.deepEqual(out.snapshot.skills[0].files, FILES);
});

// ---- installing ----

test('installing a root skill writes exactly the listed files, and a second run changes nothing', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const fx = rootPack(t, repo);
  const project = scratch(t, 'project-');
  const install = () => installPack({ packFile: fx.file, scope: 'project', dir: project, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean' } });
  const first = install();
  assert.deepEqual(first.results.map((r) => [r.name, r.action]), [['humanizer', 'installed']]);
  const skill = join(project, '.claude', 'skills', 'humanizer');
  assert.deepEqual(filesIn(skill), ['LICENSE', 'SKILL.md', 'references/style.md']);
  assert.equal(JSON.parse(readFileSync(join(project, '.claude', 'aikit-skills.json'), 'utf8')).skills.humanizer.path, '.');
  const before = statSync(join(skill, 'SKILL.md')).mtimeMs;
  const record = readFileSync(join(project, '.claude', 'aikit-skills.json'), 'utf8');
  assert.deepEqual(install().results.map((r) => r.action), ['unchanged']);
  assert.equal(statSync(join(skill, 'SKILL.md')).mtimeMs, before);
  assert.equal(readFileSync(join(project, '.claude', 'aikit-skills.json'), 'utf8'), record);
});

// ---- reviews ----

test('a review of a root file that is not in files is missing, and stops the bundle', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const accepted = [{ rule: 'E2', file: 'README.md', reason: 'The readme, reviewed.', fileHash: fileHash(HUMANIZER['README.md']) }];
  const fx = rootPack(t, repo, { extra: { accepted } });
  const rows = listReviews(fx.file, { work: scratch(t, 'work-') });
  assert.deepEqual(rows.map((r) => [r.file, r.state]), [['README.md', 'missing']]);
  assert.throws(() => fakePackBundle(fx.file, fx.out), /humanizer: these reviewed files changed.*accepted E2 in README\.md: no file of that name among the skill's hashed files .*a skill at its repository's root holds only the files it lists in files/);
});

// ---- resolving ----

test('the same root skill reached twice with other files is refused; with the same files in another order it is kept once', LIMIT, (t) => {
  const repo = humanizerRepo(t);
  const entry = { name: 'humanizer', kind: 'outside', source: repo.url, commit: repo.first, path: '.', files: FILES, licence: 'MIT' };
  const used = packRepo(t, v3([entry], { name: 'writing' }));
  const fx = rootPack(t, repo, { files: ['SKILL.md', 'LICENSE'] });
  fx.write({ ...fx.pack, uses: [used.use()] });
  assert.throws(() => resolvePack(fx.file, { work: scratch(t, 'work-') }), /skill "humanizer" is reached twice with different pins: from writing .* and from pack\.json/);
  fx.write({ ...fx.pack, uses: [used.use()], skills: [{ ...fx.pack.skills[0], files: [...FILES].reverse() }] });
  assert.deepEqual(resolvePack(fx.file, { work: scratch(t, 'work-') }).skills.map((s) => `${s.name}@${s.pack}`), ['humanizer@writing']);
});
