// `aikit skills install --pack`: resolve the pack, check every skill as the
// bundler does (pin, hash, reviewed files, scan), then copy the checked bytes
// into Claude Code's skills folder. All or nothing, and idempotent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, renameSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileNameProblem, installPack, RECORD } from '../lib/install.mjs';
import { skillHash } from '../lib/hash.mjs';
import { FAKE_SCANNER, fileHash, json, packRepos } from './fixtures/registry.mjs';
import { scratch, skillMd } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const AIKIT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aikit.mjs');
const env = (mode = 'clean') => ({ ...process.env, FAKE_SCANNER_MODE: mode });
const install = (packFile, opts = {}) => installPack({ packFile, scanner: FAKE_SCANNER, env: env(opts.mode), ...opts });
const skillsIn = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const record = (claudeDir) => JSON.parse(readFileSync(join(claudeDir, RECORD), 'utf8'));

test('installs the app pack\'s own and used skills into the project\'s .claude/skills, each with its pinned hash', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  const r = install(fx.appFile, { scope: 'project', dir: project });
  const skills = join(project, '.claude', 'skills');
  assert.equal(r.target, skills);
  assert.deepEqual(skillsIn(skills), ['app-skill', 'base', 'tools']);
  assert.deepEqual(r.results.map((x) => [x.name, x.pack, x.action]), [['base', 'platform', 'installed'], ['tools', 'platform', 'installed'], ['app-skill', 'app', 'installed']]);
  for (const x of r.results) assert.equal(skillHash(join(skills, x.name)), x.hash);
  assert.equal(readFileSync(join(skills, 'tools', 'SKILL.md'), 'utf8'), skillMd('tools'));
  const rec = record(join(project, '.claude'));
  assert.equal(rec.skills.tools.commit, fx.platformCommit);
  assert.equal(rec.skills.tools.pack, 'platform');
  assert.equal(rec.skills.tools.hash, r.results[1].hash);
});

test('user scope installs into ~/.claude/skills, or $CLAUDE_CONFIG_DIR/skills when it is set', LIMIT, (t) => {
  const fx = packRepos(t);
  const home = scratch(t, 'home-');
  const r = install(fx.appFile, { scope: 'user', home, env: { ...env(), CLAUDE_CONFIG_DIR: '' } });
  assert.equal(r.target, join(home, '.claude', 'skills'));
  assert.deepEqual(skillsIn(r.target), ['app-skill', 'base', 'tools']);
  const config = scratch(t, 'config-');
  const r2 = install(fx.appFile, { scope: 'user', home, env: { ...env(), CLAUDE_CONFIG_DIR: config } });
  assert.equal(r2.target, join(config, 'skills'));
  assert.deepEqual(skillsIn(r2.target), ['app-skill', 'base', 'tools']);
});

test('a second run changes nothing and says each skill is unchanged', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const file = join(project, '.claude', 'skills', 'base', 'SKILL.md');
  const before = statSync(file).mtimeMs;
  const recBefore = readFileSync(join(project, '.claude', RECORD), 'utf8');
  const r = install(fx.appFile, { scope: 'project', dir: project });
  assert.deepEqual(r.results.map((x) => x.action), ['unchanged', 'unchanged', 'unchanged']);
  assert.equal(statSync(file).mtimeMs, before);
  assert.equal(readFileSync(join(project, '.claude', RECORD), 'utf8'), recBefore);
});

test('a new pin updates a skill aikit installed, and leaves the others alone', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const next = fx.platform.commit({ 'skills/tools/SKILL.md': skillMd('tools', '# changed\n') }, 'tools v2');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  const r = install(fx.appFile, { scope: 'project', dir: project });
  assert.deepEqual(r.results.map((x) => [x.name, x.action]), [['base', 'unchanged'], ['tools', 'updated'], ['app-skill', 'unchanged']]);
  assert.match(readFileSync(join(project, '.claude', 'skills', 'tools', 'SKILL.md'), 'utf8'), /# changed/);
  assert.equal(record(join(project, '.claude')).skills.tools.commit, next);
  // No work folder is left beside the skills.
  assert.deepEqual(skillsIn(join(project, '.claude', 'skills')), ['app-skill', 'base', 'tools']);
});

test('a skill folder changed by hand is refused, nothing is written, and --replace overwrites it', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const skills = join(project, '.claude', 'skills');
  writeFileSync(join(skills, 'base', 'SKILL.md'), 'edited by hand\n');
  const next = fx.platform.commit({ 'skills/tools/SKILL.md': skillMd('tools', '# changed\n') }, 'tools v2');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /base: .*base differs from what aikit installed.*--replace/s);
  // All or nothing: tools was not updated either.
  assert.doesNotMatch(readFileSync(join(skills, 'tools', 'SKILL.md'), 'utf8'), /# changed/);
  assert.equal(readFileSync(join(skills, 'base', 'SKILL.md'), 'utf8'), 'edited by hand\n');
  const r = install(fx.appFile, { scope: 'project', dir: project, replace: true });
  assert.equal(r.results.find((x) => x.name === 'base').action, 'updated');
  assert.equal(readFileSync(join(skills, 'base', 'SKILL.md'), 'utf8'), skillMd('base'));
});

test('a folder of the same name that aikit never installed is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude', 'skills', 'base'), { recursive: true });
  writeFileSync(join(project, '.claude', 'skills', 'base', 'SKILL.md'), skillMd('base', '# someone else\'s\n'));
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /base: .*not installed by aikit.*--replace/s);
  assert.deepEqual(skillsIn(join(project, '.claude', 'skills')), ['base']);
});

test('a folder of the same name with the same content, not yet recorded, is taken over as unchanged', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude', 'skills', 'base'), { recursive: true });
  writeFileSync(join(project, '.claude', 'skills', 'base', 'SKILL.md'), skillMd('base'));
  const r = install(fx.appFile, { scope: 'project', dir: project });
  assert.equal(r.results.find((x) => x.name === 'base').action, 'unchanged');
  assert.ok(record(join(project, '.claude')).skills.base);
});

test('a link or a file where a skill folder goes is refused, even with --replace', LIMIT, (t) => {
  const fx = packRepos(t);
  for (const make of [
    (at) => symlinkSync(scratch(t, 'elsewhere-'), at),
    (at) => writeFileSync(at, 'a file'),
  ]) {
    const project = scratch(t, 'project-');
    mkdirSync(join(project, '.claude', 'skills'), { recursive: true });
    make(join(project, '.claude', 'skills', 'tools'));
    assert.throws(() => install(fx.appFile, { scope: 'project', dir: project, replace: true }), /tools: .*is not a plain folder/);
    assert.deepEqual(skillsIn(join(project, '.claude', 'skills')), ['tools']);
  }
});

test('a reviewed file whose bytes changed (stale fileHash) stops the install before anything is written', LIMIT, (t) => {
  const fx = packRepos(t, { platformFiles: { 'skills/base/FLAG-ME': '1' } });
  const accepted = (hash) => [{ rule: 'E2', file: 'FLAG-ME', reason: 'a test hit', fileHash: hash }];
  const pack = (hash) => ({
    ...fx.platformPack, version: 2,
    skills: fx.platformPack.skills.map((s) => (s.name === 'base' ? { ...s, accepted: accepted(hash) } : s)),
  });
  const next = fx.platform.commit({ 'pack.json': json(pack('0'.repeat(64))) }, 'stale review');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  const project = scratch(t, 'project-');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /base: these reviewed files changed.*FLAG-ME.*\(a skill of pack platform\)/s);
  assert.equal(existsSync(join(project, '.claude')), false);
  // With the hash as reviewed, the same pack installs.
  const ok = fx.platform.commit({ 'pack.json': json(pack(fileHash('1'))) }, 'fresh review');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: ok }] });
  assert.equal(install(fx.appFile, { scope: 'project', dir: project }).results.length, 3);
});

test('a scanner hit nobody reviewed stops the install before anything is written', LIMIT, (t) => {
  const fx = packRepos(t, { platformFiles: { 'skills/tools/FLAG-ME': 'x' } });
  const project = scratch(t, 'project-');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /tools: failed the scan: score 75.*\(a skill of pack platform\)/);
  assert.equal(existsSync(join(project, '.claude')), false);
});

test('a skill whose content differs from the pack\'s recorded hash is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  fx.writeApp({ ...fx.appPack, skills: [{ ...fx.appPack.skills[0], hash: '0'.repeat(64) }] });
  const project = scratch(t, 'project-');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /app-skill: hash .* differs from the manifest's/);
  assert.equal(existsSync(join(project, '.claude')), false);
});

test('--skill installs the named skills and what they require', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  const r = install(fx.appFile, { scope: 'project', dir: project, skills: ['tools'] });
  assert.deepEqual(r.results.map((x) => x.name), ['base', 'tools']);
  assert.deepEqual(skillsIn(join(project, '.claude', 'skills')), ['base', 'tools']);
});

test('an executable file keeps its executable bit; only the hashed files are copied', LIMIT, (t) => {
  const fx = packRepos(t, { platformFiles: { 'skills/base/run.sh': '#!/bin/sh\necho hi\n', 'skills/base/metadata.json': '{}' } });
  chmodSync(join(fx.platform.dir, 'skills/base/run.sh'), 0o755);
  const next = fx.platform.commit({ 'pack.json': json(fx.platformPack) }, 'exec bit');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const base = join(project, '.claude', 'skills', 'base');
  assert.ok(statSync(join(base, 'run.sh')).mode & 0o100);
  assert.equal(existsSync(join(base, 'metadata.json')), false);
});

test('an unreadable install record is an error that names it, and nothing is written', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude'), { recursive: true });
  writeFileSync(join(project, '.claude', RECORD), 'not json');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), new RegExp(`${RECORD.replace('.', '\\.')}`));
  assert.equal(existsSync(join(project, '.claude', 'skills')), false);
});

test('the scope must be project or user', (t) => {
  assert.throws(() => installPack({ packFile: 'x', scope: 'global', dir: '.' }), /scope must be project or user/);
});

test('aikit skills install: prints one line per skill, and refuses a bad scope with the usage', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  const run = (...args) => spawnSync(process.execPath, [AIKIT, 'skills', 'install', ...args], { encoding: 'utf8', env: { ...env(), AIKIT_SCANNER: FAKE_SCANNER } });
  const ok = run('--pack', fx.appFile, '--dir', project);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /installed +base \(platform\)/);
  assert.match(ok.stdout, new RegExp(`into ${join(project, '.claude', 'skills')}`));
  const again = run('--pack', fx.appFile, '--dir', project, '--scope', 'project');
  assert.match(again.stdout, /unchanged +tools \(platform\)/);
  const bad = run('--pack', fx.appFile, '--scope', 'everywhere');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Usage: aikit skills install/);
  const both = run('--pack', fx.appFile, '--scope', 'user', '--dir', project);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /--dir is for project scope/);
});

test('an update never deletes what the skill hash does not cover: a folder holding .git, metadata.json or a link is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  const next = fx.platform.commit({ 'skills/base/SKILL.md': skillMd('base', '# v2\n') }, 'base v2');
  for (const [what, add] of [
    ['.git', (d) => { mkdirSync(join(d, '.git')); writeFileSync(join(d, '.git', 'HEAD'), 'ref\n'); }],
    ['metadata.json', (d) => writeFileSync(join(d, 'metadata.json'), '{}')],
    ['a link', (d) => symlinkSync(scratch(t, 'data-'), join(d, 'data'))],
  ]) {
    const project = scratch(t, 'project-');
    fx.writeApp();
    install(fx.appFile, { scope: 'project', dir: project });
    const base = join(project, '.claude', 'skills', 'base');
    add(base);
    fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
    assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /base: .*holds files .*did not install/s, what);
    assert.deepEqual(skillsIn(base).length > 1, true, what);
    assert.equal(readFileSync(join(base, 'SKILL.md'), 'utf8'), skillMd('base'), what);
  }
});

test('a skill of the same name from another source does not replace an installed one without --replace', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const other = packRepos(t);
  const next = other.platform.commit({ 'skills/tools/SKILL.md': skillMd('tools', '# someone else\'s tools\n') }, 'other tools');
  other.writeApp({ ...other.appPack, uses: [{ ...other.appPack.uses[0], commit: next }] });
  assert.throws(() => install(other.appFile, { scope: 'project', dir: project }), /tools: .*was installed from .*--replace/s);
  assert.doesNotMatch(readFileSync(join(project, '.claude', 'skills', 'tools', 'SKILL.md'), 'utf8'), /someone else/);
  assert.equal(record(join(project, '.claude')).skills.tools.source, fx.platform.url);
});

test('the record is written after each skill, so a failure partway leaves it true to the folders', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const before = record(join(project, '.claude')).skills;
  const next = fx.platform.commit({ 'skills/base/SKILL.md': skillMd('base', '# v2\n'), 'skills/tools/SKILL.md': skillMd('tools', '# v2\n') }, 'v2');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  // The second skill's copy fails before anything of it is written.
  let calls = 0;
  const failSecond = () => { calls += 1; if (calls === 2) throw new Error('disk full'); };
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project, hooks: { beforeCopy: failSecond } }), /tools: disk full/);
  const after = record(join(project, '.claude')).skills;
  assert.equal(after.base.commit, next);
  assert.equal(after.base.hash, skillHash(join(project, '.claude', 'skills', 'base')));
  assert.equal(after.tools.hash, before.tools.hash);
  // The next run finishes the job.
  const r = install(fx.appFile, { scope: 'project', dir: project });
  assert.deepEqual(r.results.map((x) => [x.name, x.action]), [['base', 'unchanged'], ['tools', 'updated'], ['app-skill', 'unchanged']]);
});

test('an install record that is a link is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude'), { recursive: true });
  symlinkSync(join(scratch(t, 'elsewhere-'), 'x.json'), join(project, '.claude', RECORD));
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /is a link/);
  assert.equal(existsSync(join(project, '.claude', 'skills')), false);
});

test('a copy that does not hash to the checked skill is never swapped in, and its work folder goes', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const next = fx.platform.commit({ 'skills/base/SKILL.md': skillMd('base', '# v2\n') }, 'base v2');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  const afterCopy = (p, folder) => { if (p.entry.name === 'base') writeFileSync(join(folder, 'SKILL.md'), 'not what was checked\n'); };
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project, hooks: { afterCopy } }), /base: the copy hashes to .*, not /);
  const skills = join(project, '.claude', 'skills');
  assert.equal(readFileSync(join(skills, 'base', 'SKILL.md'), 'utf8'), skillMd('base'));
  assert.deepEqual(skillsIn(skills), ['app-skill', 'base', 'tools']);
});

test('when the swap and the rollback both fail, the old folder is kept and the error names it', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  install(fx.appFile, { scope: 'project', dir: project });
  const next = fx.platform.commit({ 'skills/base/SKILL.md': skillMd('base', '# v2\n') }, 'base v2');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: next }] });
  let calls = 0;
  const rename = (from, to) => { calls += 1; if (calls > 1) throw new Error(`cannot rename ${from}`); renameSync(from, to); };
  let message = '';
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project, hooks: { rename } }), (e) => { message = e.message; return /base: .*the old folder is kept at /.test(e.message); });
  const kept = /kept at (\S+)$/.exec(message)[1];
  assert.equal(readFileSync(join(kept, 'SKILL.md'), 'utf8'), skillMd('base'));
});

test('file names that differ only in case, or hold a backslash, are refused before anything is written', () => {
  const f = (name) => ({ name });
  assert.equal(fileNameProblem([f('SKILL.md'), f('notes.md')]), null);
  assert.match(fileNameProblem([f('Notes.md'), f('SKILL.md'), f('notes.md')]), /differ only in letter case or Unicode form: Notes\.md and notes\.md/);
  assert.match(fileNameProblem([f('a\\b.md')]), /backslash/);
  assert.match(fileNameProblem([f('Docs/a.md'), f('docs/b.md')]), /Docs and docs/);
  assert.match(fileNameProblem([f('Foo'), f('foo/x')]), /Foo and foo/);
  assert.match(fileNameProblem([f('caf\u00e9.md'), f('cafe\u0301.md')]), /Unicode form/);
  assert.equal(fileNameProblem([f('docs/a.md'), f('docs/b.md')]), null);
});

test('a skill named like an object property is still judged by the record alone', LIMIT, (t) => {
  const fx = packRepos(t);
  fx.app.commit({ 'skills/constructor/SKILL.md': skillMd('constructor') }, 'constructor');
  fx.writeApp({ ...fx.appPack, skills: [{ name: 'constructor', kind: 'own', path: 'skills/constructor', licence: 'Proprietary (no licence file)' }] });
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude', 'skills', 'constructor'), { recursive: true });
  writeFileSync(join(project, '.claude', 'skills', 'constructor', 'SKILL.md'), 'someone else\'s\n');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /constructor: .*was not installed by aikit/);
});

test('a file name the copy cannot write stops the install before any skill is written', LIMIT, (t) => {
  // tools comes after base: without the check in the plan, base would be in place first.
  const fx = packRepos(t, { platformFiles: { 'skills/tools/a\\b.md': 'x\n' } });
  const project = scratch(t, 'project-');
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /nothing was installed: tools: a file name holds a backslash/);
  assert.equal(existsSync(join(project, '.claude', 'skills')), false);
});

test('a link where the record\'s part file goes is never followed', LIMIT, (t) => {
  const fx = packRepos(t);
  const project = scratch(t, 'project-');
  mkdirSync(join(project, '.claude'), { recursive: true });
  const elsewhere = join(scratch(t, 'elsewhere-'), 'target.json');
  symlinkSync(elsewhere, join(project, '.claude', `${RECORD}.${process.pid}.part`));
  assert.throws(() => install(fx.appFile, { scope: 'project', dir: project }), /EEXIST/);
  assert.equal(existsSync(elsewhere), false);
});
