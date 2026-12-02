// A folder that arrives whole, with its `.git`, controls that `.git`. Each test
// plants one way for `.git/config` to name a program, checks with plain git
// that the plant works, and then reads the folder: nothing may run.
//
// The signature and promisor tests failed on the reader before this runner.
// The monitor, hook and diff-driver tests did not: that reader already switched
// the monitor off and ran no command that reaches a hook or a diff driver. They
// are here so the reader cannot start to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitTree } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { git, gitEnv, readRepository, unknownLocalConfig } from '../../skills/agent-readiness/scripts/lib/safe-git.mjs';
import { commit, committedRepo } from './helpers.mjs';

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const plain = (repo, ...args) => spawnSync('git', args, { cwd: repo, env: ENV, encoding: 'utf8', timeout: 20000 });
const config = (repo, key, value) => execFileSync('git', ['config', key, value], { cwd: repo, env: ENV });

/** A committed repository, a marker no test may find afterwards, and a program that leaves the marker. */
function planted(t, files = { 'a.txt': 'x\n' }) {
  const repo = committedRepo(files);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const marker = join(repo, '.git', 'PWNED');
  const program = join(repo, '.git', 'plant.sh');
  writeFileSync(program, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`);
  chmodSync(program, 0o755);
  return { repo, marker, program, ran: () => existsSync(marker), reset: () => rmSync(marker, { force: true }) };
}

/** Replace HEAD with a commit that carries a signature header, so showing it asks the signature program. */
function signHead(repo) {
  const tree = plain(repo, 'rev-parse', 'HEAD^{tree}').stdout.trim();
  const body = `tree ${tree}\nauthor t <t@example.com> 1700000000 +0000\ncommitter t <t@example.com> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEE\n -----END PGP SIGNATURE-----\n\nsigned\n`;
  const id = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: repo, env: ENV, input: body, encoding: 'utf8' }).trim();
  execFileSync('git', ['reset', '-q', '--soft', id], { cwd: repo, env: ENV });
  return id;
}

test('a signature program in .git/config does not run when a signed commit is read', (t) => {
  const p = planted(t);
  const id = signHead(p.repo);
  config(p.repo, 'log.showSignature', 'true');
  config(p.repo, 'gpg.program', p.program);
  plain(p.repo, 'show', '-s', '--format=%cI', 'HEAD');
  assert.equal(p.ran(), true, 'control: plain git show runs the signature program');
  p.reset();
  const tree = gitTree(p.repo);
  assert.equal(p.ran(), false, 'gpg.program must not run');
  assert.equal(tree.revision.commit, id);
  assert.equal(tree.committedAt, '2023-11-14T22:13:20Z', 'the committer date is still read');
});

test('a promisor remote in .git/config is not asked for a missing object', (t) => {
  const p = planted(t);
  const tree = plain(p.repo, 'rev-parse', 'HEAD^{tree}').stdout.trim();
  // The commit's tree is gone, and the config says a "remote" can supply it.
  rmSync(join(p.repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2)));
  config(p.repo, 'core.repositoryformatversion', '1');
  config(p.repo, 'extensions.partialClone', 'origin');
  config(p.repo, 'remote.origin.promisor', 'true');
  config(p.repo, 'remote.origin.url', p.repo);
  config(p.repo, 'remote.origin.uploadpack', p.program);
  plain(p.repo, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status runs the remote\'s upload-pack program');
  p.reset();
  const read = gitTree(p.repo);
  assert.equal(p.ran(), false, 'remote.origin.uploadpack must not run');
  assert.deepEqual(read.files, ['a.txt']);
  assert.equal(read.revision.clean, null, 'with an object missing, clean is unknown');
});

test('a file-system monitor in .git/config does not run, set there or in a file it includes', (t) => {
  const p = planted(t);
  writeFileSync(join(p.repo, '.git', 'extra.cfg'), `[core]\n\tfsmonitor = ${p.program}\n`);
  config(p.repo, 'include.path', 'extra.cfg');
  plain(p.repo, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status runs the monitor');
  p.reset();
  assert.equal(gitTree(p.repo).revision.clean, true);
  assert.equal(p.ran(), false, 'core.fsmonitor must not run');
});

test('no hook in .git/hooks, or under a core.hooksPath, runs', (t) => {
  const p = planted(t);
  const hooks = join(p.repo, '.git', 'planted-hooks');
  for (const dir of [join(p.repo, '.git', 'hooks'), hooks]) {
    mkdirSync(dir, { recursive: true });
    for (const name of ['post-index-change', 'reference-transaction', 'post-checkout', 'pre-commit', 'pre-auto-gc', 'fsmonitor-watchman']) {
      writeFileSync(join(dir, name), readFileSync(p.program));
      chmodSync(join(dir, name), 0o755);
    }
  }
  config(p.repo, 'core.hooksPath', hooks);
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(p.repo, 'a.txt'), later, later);
  plain(p.repo, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status rewrites the index, and the hook runs');
  p.reset();
  utimesSync(join(p.repo, 'a.txt'), new Date(Date.now() + 120_000), new Date(Date.now() + 120_000));
  gitTree(p.repo);
  assert.equal(p.ran(), false, 'no hook must run');
});

test('a textconv or external diff driver in .git/config does not run', (t) => {
  const p = planted(t);
  config(p.repo, 'diff.planted.textconv', p.program);
  config(p.repo, 'diff.planted.command', p.program);
  config(p.repo, 'diff.external', p.program);
  mkdirSync(join(p.repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(p.repo, '.git', 'info', 'attributes'), '* diff=planted\n');
  writeFileSync(join(p.repo, 'a.txt'), 'changed\n');
  plain(p.repo, 'diff');
  assert.equal(p.ran(), true, 'control: plain git diff runs the driver');
  p.reset();
  assert.equal(gitTree(p.repo).revision.clean, false);
  assert.equal(p.ran(), false, 'no diff driver must run');
});

test('the reader\'s git loads none of the folder\'s config, and leaves nothing behind', (t) => {
  const p = planted(t);
  readRepository(p.repo, {}, (view) => {
    // The view's own git has no config of the folder's: a key set there is not seen.
    config(p.repo, 'planted.key', 'value');
    assert.equal(view.git(['config', '--get', 'planted.key'], { allowFail: true }).status, 1, 'the folder\'s config is not loaded');
    assert.equal(view.config(['--get', 'planted.key']).stdout, 'value', 'and is still readable as text');
  });
  assert.deepEqual(readdirSync(tmpdir()).filter((n) => n.startsWith('read-git-')).filter((n) => existsSync(join(tmpdir(), n, 'config')) && readFileSync(join(tmpdir(), n, 'HEAD'), 'utf8').trim() === plain(p.repo, 'rev-parse', 'HEAD').stdout.trim()), [], 'the reader\'s own git directory is removed');
});

test('a caller\'s GIT_ variables that pick a repository or a git never reach git', () => {
  const env = gitEnv({
    PATH: '/bin', GIT_DIR: '/x', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x', GIT_OBJECT_DIRECTORY: '/x', GIT_COMMON_DIR: '/x', GIT_NAMESPACE: 'n',
    GIT_EXEC_PATH: '/x', GIT_CONFIG_PARAMETERS: "'a.b'='c'", GIT_EXTERNAL_DIFF: '/x', GIT_PAGER: '/x', GIT_EDITOR: '/x', GIT_ALTERNATE_OBJECT_DIRECTORIES: '/x',
    GIT_SSH_COMMAND: 'ssh -i key', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_AUTHOR_NAME: 'me', GIT_CONFIG_GLOBAL: '/home/me/.gitconfig',
  });
  assert.deepEqual(Object.keys(env).sort(), ['GIT_AUTHOR_NAME', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_NO_LAZY_FETCH', 'GIT_SSH_COMMAND', 'PATH']);
  const none = gitEnv({ PATH: '/bin', GIT_SSH_COMMAND: 'x', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_CONFIG_GLOBAL: '/home/me/.gitconfig' }, { userConfig: false });
  assert.deepEqual(none, { PATH: '/bin', GIT_SSH_COMMAND: 'x', GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, 'without the developer\'s config, their config variables go too');
});

test('unknownLocalConfig names every setting a plain new repository would not have', (t) => {
  const p = planted(t);
  assert.deepEqual(unknownLocalConfig(p.repo), [], 'a repository git init made is plain');
  config(p.repo, 'user.name', 'A Developer');
  config(p.repo, 'remote.origin.url', 'https://example.com/a.git');
  config(p.repo, 'branch.main.remote', 'origin');
  assert.deepEqual(unknownLocalConfig(p.repo), [], 'an identity and a remote are plain');
  config(p.repo, 'core.fsmonitor', p.program);
  config(p.repo, 'filter.x.clean', p.program);
  config(p.repo, 'include.path', 'extra.cfg');
  assert.deepEqual(unknownLocalConfig(p.repo), ['core.fsmonitor', 'filter.x.clean', 'include.path']);
  assert.equal(p.ran(), false);
});

// ── The reader still reads every shape of checkout ──────────────────────────

test('the reader reads a linked worktree, a split index, a subfolder and a sha256 repository', (t) => {
  const p = planted(t, { 'a.txt': 'x\n', 'sub/b.txt': 'y\n' });
  const head = plain(p.repo, 'rev-parse', 'HEAD').stdout.trim();
  assert.deepEqual(gitTree(join(p.repo, 'sub')).files, ['b.txt'], 'a subfolder lists its own files');

  const linked = `${p.repo}-linked`;
  t.after(() => rmSync(linked, { recursive: true, force: true }));
  execFileSync('git', ['worktree', 'add', '-q', linked, '-b', 'linked'], { cwd: p.repo, env: ENV });
  const inLinked = gitTree(linked);
  assert.deepEqual([inLinked.files, inLinked.revision], [['a.txt', 'sub/b.txt'], { commit: head, clean: true }]);
  writeFileSync(join(linked, 'a.txt'), 'changed\n');
  assert.equal(gitTree(linked).revision.clean, false, 'the linked worktree has its own index');
  assert.equal(gitTree(p.repo).revision.clean, true);

  execFileSync('git', ['update-index', '--split-index'], { cwd: p.repo, env: ENV });
  writeFileSync(join(p.repo, 'c.txt'), 'z\n');
  execFileSync('git', ['add', 'c.txt'], { cwd: p.repo, env: ENV });
  assert.ok(readdirSync(join(p.repo, '.git')).some((n) => n.startsWith('sharedindex.')), 'fixture: the index is split');
  const split = gitTree(p.repo);
  assert.deepEqual([split.files, split.revision.clean], [['a.txt', 'c.txt', 'sub/b.txt'], false]);

  const sha256 = join(p.repo, '.git', 'sha256-repo');
  mkdirSync(sha256);
  execFileSync('git', ['init', '-q', '--object-format=sha256'], { cwd: sha256, env: ENV });
  const id = commit(sha256, { 'a.txt': 'x\n' }, 'first');
  assert.equal(id.length, 64);
  assert.deepEqual(gitTree(sha256).revision, { commit: id, clean: true });
});

test('a setting that describes the disk is carried across, and only as a plain word', (t) => {
  const p = planted(t);
  chmodSync(join(p.repo, 'a.txt'), 0o755);
  assert.equal(gitTree(p.repo).revision.clean, false, 'control: a mode change is a change');
  config(p.repo, 'core.filemode', 'false');
  assert.equal(gitTree(p.repo).revision.clean, true, 'core.filemode=false is honoured');
  // A value that would write a second setting into the reader's own config.
  config(p.repo, 'core.eol', 'lf\n[planted]\n\tkey = yes');
  readRepository(p.repo, {}, (view) => {
    assert.equal(view.git(['config', '--get', 'core.filemode']).stdout, 'false', 'control: a plain word is carried');
    assert.equal(view.git(['config', '--get', 'planted.key'], { allowFail: true }).status, 1, 'a value that is not a plain word is left out');
    assert.equal(view.git(['config', '--get', 'core.eol'], { allowFail: true }).status, 1, 'core.eol is left out');
  });
});

test('git for the kit\'s own repositories runs no hook and checks what it fetches', (t) => {
  const p = planted(t);
  const hook = join(p.repo, '.git', 'hooks', 'reference-transaction');
  mkdirSync(join(p.repo, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, readFileSync(p.program));
  chmodSync(hook, 0o755);
  plain(p.repo, 'update-ref', 'refs/heads/control', 'HEAD');
  assert.equal(p.ran(), true, 'control: plain git update-ref runs the hook');
  p.reset();
  git(['update-ref', 'refs/heads/other', 'HEAD'], { dir: p.repo, env: ENV });
  assert.equal(p.ran(), false, 'no hook runs');
  assert.equal(git(['config', '--get', 'fetch.fsckObjects'], { dir: p.repo, env: ENV }).stdout, 'true');
  assert.equal(git(['config', '--get', 'core.fsmonitor'], { dir: p.repo, env: ENV }).stdout, 'false');
  assert.throws(() => git(['rev-parse', '--verify', 'nope'], { dir: p.repo, env: ENV }), (e) => e.status === 128 && /git rev-parse failed \(exit 128\)/.test(e.message));
});
