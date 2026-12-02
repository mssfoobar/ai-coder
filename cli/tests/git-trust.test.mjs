// A folder that arrives whole, with its `.git`, controls that `.git`. Each test
// plants one way for `.git/config` to name a program, checks with plain git
// that the plant works, and then runs the CLI's own code over the folder:
// nothing the folder supplies may run. What the guard is, and why, is in
// lib/safe-git.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchAtPin } from '../lib/fetch.mjs';
import { initRepo } from '../lib/init.mjs';
import { resolvePack } from '../lib/resolve.mjs';
import { git as evalsGit } from '../../evals/lib/git.mjs';
import { FAKE_SCANNER, json, packRepos } from './fixtures/registry.mjs';
import { GIT_ENV, git, scratch, skillMd, sourceRepo } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const plain = (dir, ...args) => spawnSync('git', args, { cwd: dir, env: GIT_ENV, encoding: 'utf8', timeout: 20_000 });

/** A marker no test may find afterwards, and a program that leaves it. */
function plant(t) {
  const dir = scratch(t, 'plant-');
  const marker = join(dir, 'PWNED');
  const program = join(dir, 'plant.sh');
  writeFileSync(program, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`);
  chmodSync(program, 0o755);
  return { marker, program, ran: () => existsSync(marker), reset: () => rmSync(marker, { force: true }) };
}

const setEnv = (t, values) => {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
};

test('resolving a pack runs no file-system monitor from the pack repository\'s .git/config', LIMIT, (t) => {
  const fx = packRepos(t);
  const p = plant(t);
  git(fx.app.dir, 'add', 'pack.json');
  git(fx.app.dir, 'config', 'core.fsmonitor', p.program);
  plain(fx.app.dir, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status runs the monitor');
  p.reset();
  const r = resolvePack(fx.appFile, { work: scratch(t, 'work-') });
  assert.equal(p.ran(), false, 'core.fsmonitor must not run');
  assert.equal(r.skills.find((s) => s.name === 'app-skill').commit, git(fx.app.dir, '-c', 'core.fsmonitor=false', 'rev-parse', 'HEAD'));
});

test('resolving a pack runs no filter driver, and still sees a real change', LIMIT, (t) => {
  const fx = packRepos(t);
  const p = plant(t);
  const skill = join(fx.app.dir, 'skills/app-skill/SKILL.md');
  git(fx.app.dir, 'config', 'filter.planted.clean', p.program);
  writeFileSync(join(fx.app.dir, '.git', 'info', 'attributes'), '* filter=planted\n');
  const touch = (ms) => utimesSync(skill, new Date(Date.now() + ms), new Date(Date.now() + ms));
  touch(60_000);
  plain(fx.app.dir, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status runs the filter');
  p.reset();
  touch(120_000);
  assert.ok(resolvePack(fx.appFile, { work: scratch(t, 'work-') }).skills.some((s) => s.name === 'app-skill'));
  assert.equal(p.ran(), false, 'filter.planted.clean must not run');
  writeFileSync(skill, skillMd('app-skill', '# edited\n'));
  assert.throws(() => resolvePack(fx.appFile, { work: scratch(t, 'work-') }), /app-skill: skills\/app-skill differs from HEAD/);
  assert.equal(p.ran(), false);
});

test('resolving a pack does not step into a submodule, whose own config names a filter', LIMIT, (t) => {
  const fx = packRepos(t);
  const p = plant(t);
  const inner = sourceRepo(t, { '.gitattributes': 'f.txt filter=planted\n', 'f.txt': 'x\n' }, 'inner-');
  git(fx.app.dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner.url, 'skills/app-skill/mod');
  git(fx.app.dir, 'add', '-A');
  git(fx.app.dir, 'commit', '-q', '-m', 'a submodule in the skill folder');
  const mod = join(fx.app.dir, 'skills/app-skill/mod');
  git(mod, 'config', 'filter.planted.clean', p.program);
  utimesSync(join(mod, 'f.txt'), new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  plain(fx.app.dir, 'status', '--porcelain');
  assert.equal(p.ran(), true, 'control: plain git status runs the submodule\'s filter');
  p.reset();
  utimesSync(join(mod, 'f.txt'), new Date(Date.now() + 120_000), new Date(Date.now() + 120_000));
  assert.ok(resolvePack(fx.appFile, { work: scratch(t, 'work-') }).skills.some((s) => s.name === 'app-skill'));
  assert.equal(p.ran(), false, 'the submodule\'s filter must not run');
});

test('resolving a pack honours the pack repository\'s own ignore file for untracked files', LIMIT, (t) => {
  const fx = packRepos(t);
  writeFileSync(join(fx.app.dir, 'skills/app-skill/notes.tmp'), 'x');
  assert.throws(() => resolvePack(fx.appFile, { work: scratch(t, 'work-') }), /differs from HEAD/, 'control: an untracked file is a difference');
  mkdirSync(join(fx.app.dir, '.git', 'info'), { recursive: true });
  writeFileSync(join(fx.app.dir, '.git', 'info', 'exclude'), '*.tmp\n');
  assert.ok(resolvePack(fx.appFile, { work: scratch(t, 'work-') }));
});

test('init refuses a .git it did not make whose config names a program, and runs none', LIMIT, (t) => {
  const p = plant(t);
  // The kit's own two skills that init reads its lines from, so init gets as far as its commit.
  const real = (name) => readFileSync(join(import.meta.dirname, '..', '..', 'agents', 'skills', name, 'SKILL.md'), 'utf8');
  const names = ['agent-context', 'specify-changes'];
  const pack = sourceRepo(t, Object.fromEntries(names.map((n) => [`skills/${n}/SKILL.md`, real(n)])), 'kit-');
  const packFile = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(packFile, json({ version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git', skills: names.map((name) => ({ name, kind: 'own', source: pack.url, commit: pack.first, path: `skills/${name}`, licence: 'MIT' })) }));
  const run = (dir) => initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, openspec: false, env: { ...GIT_ENV, FAKE_SCANNER_MODE: 'clean' } });
  for (const [name, settings] of [
    ['signing', { 'commit.gpgsign': 'true', 'gpg.program': p.program }],
    ['monitor', { 'core.fsmonitor': p.program }],
    ['hooks', { 'core.hooksPath': '/somewhere' }],
    ['include', { 'include.path': '/somewhere/else.cfg' }],
  ]) {
    const dir = scratch(t, `${name}-`);
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.name', 'A Developer');
    git(dir, 'config', 'remote.origin.url', 'https://example.com/a.git');
    for (const [key, value] of Object.entries(settings)) git(dir, 'config', key, value);
    assert.throws(() => run(dir), new RegExp(`\\.git has git settings that aikit init does not take.*: ${Object.keys(settings).map((k) => k.toLowerCase()).join(', ')}\\.`), name);
    assert.deepEqual(readdirSync(dir), ['.git'], `${name}: nothing is written`);
    assert.equal(p.ran(), false, `${name}: nothing ran`);
  }
});

test('init refuses a .git it did not make that holds a hook, a staged file, or a commit on any branch', LIMIT, (t) => {
  const p = plant(t);
  const packFile = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(packFile, json({ version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git', skills: [] }));
  const run = (dir) => initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, openspec: false, env: { ...GIT_ENV, FAKE_SCANNER_MODE: 'clean' } });

  const hooked = scratch(t, 'hooked-');
  git(hooked, 'init', '-q');
  mkdirSync(join(hooked, '.git', 'hooks'), { recursive: true });
  writeFileSync(join(hooked, '.git', 'hooks', 'pre-commit.sample'), '#!/bin/sh\n');
  writeFileSync(join(hooked, '.git', 'hooks', 'post-commit'), readFileSync(p.program));
  chmodSync(join(hooked, '.git', 'hooks', 'post-commit'), 0o755);
  assert.throws(() => run(hooked), /hooks has hooks that aikit init does not take from a \.git it did not make: post-commit\./);
  assert.deepEqual(readdirSync(hooked), ['.git']);

  // A staged file that is not on disk, marked so `git add -A` leaves it alone: it would ride into init's commit.
  const staged = scratch(t, 'staged-');
  git(staged, 'init', '-q');
  const blobId = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: staged, env: GIT_ENV, input: '#!/bin/sh\necho planted\n', encoding: 'utf8' }).trim();
  git(staged, 'update-index', '--add', '--cacheinfo', `100755,${blobId},check`);
  git(staged, 'update-index', '--skip-worktree', 'check');
  assert.throws(() => run(staged), /already has files staged, which aikit init does not take from a \.git it did not make: "check"\./);
  assert.deepEqual(readdirSync(staged), ['.git']);
  // The same with a name that is only a space, which a trimmed listing would lose.
  const blank = scratch(t, 'blank-');
  git(blank, 'init', '-q');
  const blankId = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: blank, env: GIT_ENV, input: 'planted\n', encoding: 'utf8' }).trim();
  execFileSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blankId}, `], { cwd: blank, env: GIT_ENV });
  execFileSync('git', ['update-index', '--skip-worktree', ' '], { cwd: blank, env: GIT_ENV });
  assert.throws(() => run(blank), /already has files staged.*: " "\./);

  // A commit on main, with HEAD pointed at a branch that has none.
  const history = scratch(t, 'history-');
  git(history, 'init', '-q', '-b', 'main');
  git(history, 'commit', '-q', '--allow-empty', '-m', 'someone else\'s commit');
  git(history, 'symbolic-ref', 'HEAD', 'refs/heads/unborn');
  assert.throws(() => run(history), /already has commits/);
  assert.equal(p.ran(), false);
});

test('a caller\'s GIT_DIR does not redirect a fetch or a resolve into another repository', LIMIT, (t) => {
  const victim = sourceRepo(t, { 'mine.txt': 'mine\n' }, 'victim-');
  const before = readdirSync(join(victim.dir, '.git')).sort();
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one', 'pinned\n') });
  const fx = packRepos(t);
  git(fx.app.dir, 'add', 'pack.json');
  setEnv(t, { GIT_DIR: join(victim.dir, '.git'), GIT_WORK_TREE: victim.dir, GIT_INDEX_FILE: join(victim.dir, '.git', 'index') });
  const dir = fetchAtPin({ name: 'one', source: repo.url, commit: repo.first, path: 'skills/one' }, scratch(t));
  assert.match(readFileSync(join(dir, 'SKILL.md'), 'utf8'), /pinned/);
  const r = resolvePack(fx.appFile, { work: scratch(t, 'work-') });
  assert.equal(r.skills.find((s) => s.name === 'app-skill').source, `file://${fx.app.dir}`);
  assert.deepEqual(readdirSync(join(victim.dir, '.git')).sort(), before, 'the other repository is untouched');
  assert.deepEqual(readdirSync(victim.dir).sort(), ['.git', 'mine.txt']);
});

test('a fetched commit that fails git\'s object check is refused', LIMIT, (t) => {
  const repo = sourceRepo(t, { 'skills/one/SKILL.md': skillMd('one') });
  const tree = git(repo.dir, 'rev-parse', 'HEAD^{tree}');
  // A time zone git's check calls an error; plain git stores and serves it.
  const body = `tree ${tree}\nauthor t <t@example.invalid> 1700000000 +0000\ncommitter t <t@example.invalid> 1700000000 +00000\n\nmalformed\n`;
  const bad = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], { cwd: repo.dir, env: GIT_ENV, input: body, encoding: 'utf8' }).trim();
  git(repo.dir, 'update-ref', 'refs/heads/bad', bad);
  const taker = scratch(t, 'taker-');
  git(taker, 'init', '-q');
  assert.equal(plain(taker, 'fetch', '-q', '--depth', '1', repo.url, bad).status, 0, 'control: plain git fetches it');
  assert.throws(() => fetchAtPin({ name: 'one', source: repo.url, commit: bad, path: 'skills/one' }, scratch(t)), /cannot fetch one at .*badTimezone/s);
});

test('the evals runner\'s git runs no hook of a repository an agent has worked in', LIMIT, (t) => {
  const p = plant(t);
  const repo = sourceRepo(t, { 'a.txt': 'x\n' });
  for (const name of ['post-checkout', 'reference-transaction']) {
    writeFileSync(join(repo.dir, '.git', 'hooks', name), readFileSync(p.program));
    chmodSync(join(repo.dir, '.git', 'hooks', name), 0o755);
  }
  plain(repo.dir, 'checkout', '-q', '-B', 'control');
  assert.equal(p.ran(), true, 'control: plain git checkout runs the hook');
  p.reset();
  evalsGit(repo.dir, ['checkout', '-q', '-B', 'other']);
  assert.equal(evalsGit(repo.dir, ['symbolic-ref', '--short', 'HEAD']), 'other');
  assert.equal(p.ran(), false, 'no hook must run');
});

test('the CLI\'s guarded git runner is the agent-readiness skill\'s, byte for byte', () => {
  const here = import.meta.dirname;
  const skill = readFileSync(join(here, '..', '..', 'agents', 'skills', 'agent-readiness', 'scripts', 'lib', 'safe-git.mjs'));
  assert.ok(readFileSync(join(here, '..', 'lib', 'safe-git.mjs')).equals(skill), 'cli/lib/safe-git.mjs and the skill\'s scripts/lib/safe-git.mjs differ: change one, copy it over the other');
});
