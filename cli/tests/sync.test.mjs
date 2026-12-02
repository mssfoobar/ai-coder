// `aikit skills sync`: the project's own skills appear in the shared folder as
// one relative link each, each tool gets its one link, and `--check` reports
// what is missing or wrong without writing anything.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPack, RECORD } from '../lib/install.mjs';
import { syncSkills } from '../lib/sync.mjs';
import { FAKE_SCANNER, packRepos } from './fixtures/registry.mjs';
import { git, scratch, skillMd, writeFiles } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const AIKIT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aikit.mjs');
const env = { ...process.env, FAKE_SCANNER_MODE: 'clean' };

// A project with two skills of its own in agents/skills.
function project(t, extra = {}) {
  const dir = scratch(t, 'project-');
  writeFiles(dir, { 'agents/skills/team-a/SKILL.md': skillMd('team-a'), 'agents/skills/team-b/SKILL.md': skillMd('team-b'), 'agents/skills/registry.json': '{}', ...extra });
  return dir;
}
const shared = (dir) => join(dir, '.agents', 'skills');
const entries = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const run = (...args) => spawnSync(process.execPath, [AIKIT, 'skills', 'sync', ...args], { encoding: 'utf8', env: { ...env, AIKIT_SCANNER: FAKE_SCANNER } });

test('sync --own links each own skill into the shared folder, makes Claude Code\'s link, and remembers the folder', (t) => {
  const dir = project(t);
  const r = syncSkills({ dir, own: 'agents/skills' });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(entries(shared(dir)), ['team-a', 'team-b']);
  assert.equal(readlinkSync(join(shared(dir), 'team-a')), '../../agents/skills/team-a');
  assert.equal(readFileSync(join(dir, '.claude', 'skills', 'team-b', 'SKILL.md'), 'utf8'), skillMd('team-b'));
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
  assert.match(readFileSync(join(dir, '.gitattributes'), 'utf8'), /^\.agents\/skills\/\*\* -text$/m);
  assert.equal(JSON.parse(readFileSync(join(dir, '.agents', RECORD), 'utf8')).own, 'agents/skills');
  assert.deepEqual(r.changes.map((c) => [c.action, c.path]).sort(), [['added', '.gitattributes'], ['linked', '.agents/skills/team-a'], ['linked', '.agents/skills/team-b'], ['linked', '.claude/skills']]);
});

test('a second sync changes nothing, and check finds nothing', (t) => {
  const dir = project(t);
  syncSkills({ dir, own: 'agents/skills' });
  const attributes = readFileSync(join(dir, '.gitattributes'), 'utf8');
  const r = syncSkills({ dir });
  assert.deepEqual(r, { changes: [], problems: [] });
  assert.equal(readFileSync(join(dir, '.gitattributes'), 'utf8'), attributes);
  assert.deepEqual(syncSkills({ dir, check: true }), { changes: [], problems: [] });
});

test('a new own skill gets its link, and a removed one loses it', (t) => {
  const dir = project(t);
  syncSkills({ dir, own: 'agents/skills' });
  writeFiles(dir, { 'agents/skills/team-c/SKILL.md': skillMd('team-c') });
  rmSync(join(dir, 'agents', 'skills', 'team-a'), { recursive: true });
  assert.deepEqual(syncSkills({ dir, check: true }).problems, ['.agents/skills/team-c is missing: it should be a link to ../../agents/skills/team-c', '.agents/skills/team-a is a link to a skill that is gone']);
  const r = syncSkills({ dir });
  assert.deepEqual(r.changes.map((c) => [c.action, c.path]), [['linked', '.agents/skills/team-c'], ['removed', '.agents/skills/team-a']]);
  assert.deepEqual(entries(shared(dir)), ['team-b', 'team-c']);
});

test('check writes nothing and names each missing or wrong part', (t) => {
  const dir = project(t);
  const r = syncSkills({ dir, own: 'agents/skills', check: true });
  assert.deepEqual(r.problems, [
    '.claude/skills is missing: it should be a link to ../.agents/skills',
    '.gitattributes lacks the line .agents/skills/** -text',
    'the record names no own skills folder, not agents/skills; run `aikit skills sync --own agents/skills`',
  ]);
  assert.equal(existsSync(join(dir, '.agents')), false);
  assert.equal(existsSync(join(dir, '.claude')), false);
});

test('check reports a dangling link, a link pointing elsewhere, and a link checked out as text', (t) => {
  const dir = project(t);
  syncSkills({ dir, own: 'agents/skills' });
  symlinkSync('../../nowhere/ghost', join(shared(dir), 'ghost'));
  rmSync(join(shared(dir), 'team-a'));
  symlinkSync('../../elsewhere/team-a', join(shared(dir), 'team-a'));
  rmSync(join(shared(dir), 'team-b'));
  writeFileSync(join(shared(dir), 'team-b'), '../../agents/skills/team-b');
  const r = syncSkills({ dir, check: true });
  assert.deepEqual(r.problems, [
    '.agents/skills/team-a points at ../../elsewhere/team-a, not ../../agents/skills/team-a',
    '.agents/skills/team-b is a text file holding "../../agents/skills/team-b": git checked the link out as a file. Turn on links (on Windows, Developer Mode and `git config core.symlinks true`), then `git checkout -- .agents/skills/team-b`',
    '.agents/skills/ghost is a link to ../../nowhere/ghost, which is not there',
  ]);
  // Sync repoints its own link; the others it cannot fix and still reports.
  const s = syncSkills({ dir });
  assert.deepEqual(s.changes.map((c) => [c.action, c.path]), [['relinked', '.agents/skills/team-a']]);
  assert.equal(s.problems.length, 2);
  assert.equal(readlinkSync(join(shared(dir), 'team-a')), '../../agents/skills/team-a');
});

test('an own skill whose name an installed skill already has is refused, and nothing replaces the folder', LIMIT, (t) => {
  const fx = packRepos(t);
  const dir = project(t, { 'agents/skills/base/SKILL.md': skillMd('base', '# ours\n') });
  installPack({ packFile: fx.appFile, scope: 'project', dir, scanner: FAKE_SCANNER, env });
  const r = syncSkills({ dir, own: 'agents/skills' });
  assert.ok(lstatSync(join(shared(dir), 'base')).isDirectory());
  assert.ok(r.problems.some((p) => /\.agents\/skills\/base is a folder, and agents\/skills\/base is one of this project's own skills/.test(p)), r.problems.join('\n'));
});

test('install links the own skills too, and refuses a pack skill named like one of them before writing', LIMIT, (t) => {
  const fx = packRepos(t);
  const dir = project(t);
  syncSkills({ dir, own: 'agents/skills' });
  installPack({ packFile: fx.appFile, scope: 'project', dir, scanner: FAKE_SCANNER, env });
  assert.deepEqual(entries(shared(dir)), ['app-skill', 'base', 'team-a', 'team-b', 'tools']);
  writeFiles(dir, { 'agents/skills/team-c/SKILL.md': skillMd('team-c') });
  installPack({ packFile: fx.appFile, scope: 'project', dir, scanner: FAKE_SCANNER, env });
  assert.ok(lstatSync(join(shared(dir), 'team-c')).isSymbolicLink(), 'install wrote the new own skill\'s link');
  const clash = project(t, { 'agents/skills/tools/SKILL.md': skillMd('tools', '# ours\n') });
  syncSkills({ dir: clash, own: 'agents/skills' });
  assert.throws(() => installPack({ packFile: fx.appFile, scope: 'project', dir: clash, scanner: FAKE_SCANNER, env }), /nothing was installed: tools is both a skill being installed and one of this project's own skills/);
  assert.equal(existsSync(join(shared(clash), 'base')), false);
});

test('check reports an installed skill changed by hand, or missing', LIMIT, (t) => {
  const fx = packRepos(t);
  const dir = scratch(t, 'project-');
  installPack({ packFile: fx.appFile, scope: 'project', dir, scanner: FAKE_SCANNER, env });
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
  writeFileSync(join(shared(dir), 'base', 'SKILL.md'), 'edited\n');
  rmSync(join(shared(dir), 'tools'), { recursive: true });
  assert.deepEqual(syncSkills({ dir, check: true }).problems, [
    '.agents/skills/base differs from what aikit installed (changed by hand, or its line endings converted?); install again, or install with --replace',
    '.agents/skills/tools is in the record but not there; install again',
  ]);
});

test('the own folder must be a folder inside the project, and not the shared folder', (t) => {
  const dir = project(t);
  assert.throws(() => syncSkills({ dir, own: '../elsewhere' }), /not inside the project/);
  assert.throws(() => syncSkills({ dir, own: '/abs' }), /relative to the project/);
  assert.throws(() => syncSkills({ dir, own: 'no/such' }), /is not a folder/);
  mkdirSync(shared(dir), { recursive: true });
  assert.throws(() => syncSkills({ dir, own: '.agents/skills' }), /cannot be \.agents\/skills itself/);
  assert.equal(existsSync(join(dir, '.claude')), false);
});

test('committed links work in a fresh worktree, where check finds nothing to do', (t) => {
  const dir = project(t);
  git(dir, 'init', '-q', '-b', 'main');
  syncSkills({ dir, own: 'agents/skills' });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'layout');
  const tree = join(scratch(t, 'trees-'), 'wt');
  git(dir, 'worktree', 'add', '-q', tree, '-b', 'other');
  assert.deepEqual(syncSkills({ dir: tree, check: true }), { changes: [], problems: [] });
  assert.equal(readFileSync(join(tree, '.claude', 'skills', 'team-a', 'SKILL.md'), 'utf8'), skillMd('team-a'));
  assert.deepEqual(syncSkills({ dir: tree }), { changes: [], problems: [] });
});

test('aikit skills sync: prints each change; --check exits 1 on a problem and 0 when all is in order', (t) => {
  const dir = project(t);
  const bad = run('--check', '--dir', dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^\.claude\/skills is missing/m);
  const ok = run('--dir', dir, '--own', 'agents/skills');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^linked +\.agents\/skills\/team-a -> \.\.\/\.\.\/agents\/skills\/team-a$/m);
  const good = run('--check', '--dir', dir);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /in order/);
  const usage = run('--check', '--dir', dir, 'extra');
  assert.equal(usage.status, 2);
  // A record still in the old place: check says to move it, not that all is well.
  renameSync(join(dir, '.agents', RECORD), join(dir, '.claude', RECORD));
  rmSync(join(dir, '.claude', 'skills'));
  mkdirSync(join(dir, '.claude', 'skills'));
  const old = run('--check', '--dir', dir);
  assert.equal(old.status, 1);
  assert.match(old.stdout, /\.claude\/skills is a folder, not a link/);
});

test('where links cannot be made, sync writes nothing and says how to turn links on', (t) => {
  const dir = project(t);
  const symlink = () => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); };
  const r = syncSkills({ dir, own: 'agents/skills', symlink });
  assert.match(r.problems[0], /cannot make links.*Developer Mode/);
  assert.equal(existsSync(join(dir, '.agents')), false);
  assert.equal(existsSync(join(dir, '.gitattributes')), false);
});

test('a pack skill named like an own skill but for letter case is refused before anything is written', LIMIT, (t) => {
  const fx = packRepos(t);
  const dir = project(t, { 'agents/skills/Tools/SKILL.md': skillMd('Tools', '# ours\n') });
  syncSkills({ dir, own: 'agents/skills' });
  rmSync(join(shared(dir), 'Tools'));
  assert.throws(() => installPack({ packFile: fx.appFile, scope: 'project', dir, scanner: FAKE_SCANNER, env }), /nothing was installed: tools is both a skill being installed and one of this project's own skills/);
  assert.equal(existsSync(join(shared(dir), 'base')), false);
});

test('an own skill whose folder name holds a backslash gets no link, and check reports it', (t) => {
  const dir = project(t, { 'agents/skills/a\\b/SKILL.md': skillMd('ab') });
  const r = syncSkills({ dir, own: 'agents/skills' });
  assert.deepEqual(entries(shared(dir)), ['team-a', 'team-b']);
  assert.match(r.problems.join('\n'), /agents\/skills\/a\\b: a skill folder name holds a backslash/);
  assert.match(syncSkills({ dir, check: true }).problems.join('\n'), /holds a backslash/);
});

test('the own folder may not hold the shared folder, match it in another letter case, or lead out through a link', (t) => {
  const dir = project(t);
  mkdirSync(shared(dir), { recursive: true });
  symlinkSync('../extra/foo', join(shared(dir), 'foo'));
  assert.throws(() => syncSkills({ dir, own: '.agents' }), /cannot hold \.agents\/skills/);
  assert.throws(() => syncSkills({ dir, own: '.Agents/Skills' }), /cannot be \.agents\/skills itself/);
  assert.ok(lstatSync(join(shared(dir), 'foo')).isSymbolicLink(), 'no unrelated link was removed');
  const outside = scratch(t, 'outside-');
  writeFiles(outside, { 'skills/x/SKILL.md': skillMd('x') });
  symlinkSync(outside, join(dir, 'vendor'));
  assert.throws(() => syncSkills({ dir, own: 'vendor/skills' }), /leads out of the project/);
});

test('an own skill\'s link spelled with a trailing slash is the same link', (t) => {
  const dir = project(t);
  syncSkills({ dir, own: 'agents/skills' });
  rmSync(join(shared(dir), 'team-a'));
  symlinkSync('../../agents/skills/team-a/', join(shared(dir), 'team-a'));
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
});
