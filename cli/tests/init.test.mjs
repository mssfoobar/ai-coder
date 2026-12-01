// `aikit init`: a new repository with the kit set up and no stack chosen.
// The pack comes from a scratch repository holding the kit's real
// agent-context and specify-changes skills, scanned by the fake scanner.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initRepo, INIT_FILES, kitLines } from '../lib/init.mjs';
import { RECORD } from '../lib/install.mjs';
import { FAKE_SCANNER, json } from './fixtures/registry.mjs';
import { GIT_ENV, git, scratch, skillMd, sourceRepo } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AIKIT = join(ROOT, 'cli', 'bin', 'aikit.mjs');
const real = (name) => readFileSync(join(ROOT, 'agents', 'skills', name, 'SKILL.md'), 'utf8');
const ENV = { ...GIT_ENV, FAKE_SCANNER_MODE: 'clean' };

// A pack of three own skills: the kit's two that init reads its lines from, and one more.
function kitPack(t, { context = real('agent-context'), specify = real('specify-changes') } = {}) {
  const repo = sourceRepo(t, {
    'skills/agent-context/SKILL.md': context,
    'skills/specify-changes/SKILL.md': specify,
    'skills/verify-changes/SKILL.md': skillMd('verify-changes'),
  }, 'kit-');
  const pack = {
    version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git',
    skills: ['agent-context', 'specify-changes', 'verify-changes'].map((name) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT' })),
  };
  const file = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(file, json(pack));
  return file;
}

const init = (t, opts = {}) => {
  const dir = opts.dir ?? join(scratch(t, 'parent-'), 'my-idea');
  return { dir, r: initRepo({ dir, purpose: 'A tool that sorts recipes by cooking time.', packFile: kitPack(t), scanner: FAKE_SCANNER, env: ENV, ...opts }) };
};
const tracked = (dir) => git(dir, 'ls-files').split('\n').filter(Boolean);
const cli = (args, opts = {}) => spawnSync(process.execPath, [AIKIT, ...args], { encoding: 'utf8', env: { ...ENV, AIKIT_SCANNER: FAKE_SCANNER }, ...opts });

test('the two lines init writes are still where it reads them in the kit\'s own skills', () => {
  const lines = kitLines({ context: real('agent-context'), specify: real('specify-changes') });
  assert.match(lines.askFirst, /^Ask before changing anything others depend on/);
  assert.match(lines.specifyLine, /^Before changing a public contract.*`specify-changes`/);
  assert.doesNotMatch(lines.askFirst + lines.specifyLine, /\n|> /);
});

test('a missing line is an error that names the skill and the marker', () => {
  assert.throws(() => kitLines({ context: skillMd('agent-context'), specify: real('specify-changes') }), /agent-context.*write this sentence as it stands/);
  assert.throws(() => kitLines({ context: real('agent-context'), specify: skillMd('specify-changes') }), /specify-changes.*one line in the instructions file/);
});

test('makes a repository on main with the files, the pack installed and one commit', LIMIT, (t) => {
  const { dir, r } = init(t);
  assert.equal(git(dir, 'branch', '--show-current'), 'main');
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(r.committed, true);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  const files = tracked(dir);
  for (const f of INIT_FILES) assert.ok(files.includes(f), `${f} is committed`);
  for (const s of ['agent-context', 'specify-changes', 'verify-changes']) assert.ok(files.includes(`.claude/skills/${s}/SKILL.md`), `${s} is installed and committed`);
  assert.ok(files.includes(`.claude/${RECORD}`));
  // Nothing outside the list: the templates and the installed pack only.
  const extra = files.filter((f) => !INIT_FILES.includes(f) && !f.startsWith('.claude/skills/') && f !== `.claude/${RECORD}`);
  assert.deepEqual(extra, []);
  assert.deepEqual(r.files.sort(), [...INIT_FILES].sort());
});

test('AGENTS.md holds the purpose, the two kit lines read from the installed skills, and ./check', LIMIT, (t) => {
  const { dir } = init(t);
  const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
  const lines = kitLines({ context: real('agent-context'), specify: real('specify-changes') });
  assert.ok(agents.includes('A tool that sorts recipes by cooking time.'));
  assert.ok(agents.includes(`- ${lines.askFirst}\n`));
  assert.ok(agents.includes(`- ${lines.specifyLine}\n`));
  assert.match(agents, /`\.\/check`/);
  assert.match(agents, /verify-changes/);
  assert.doesNotMatch(agents, /\{\{|\}\}/);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
});

test('the lines come from the pack\'s skills, not from this repository', LIMIT, (t) => {
  const context = real('agent-context').replace('Otherwise, just\n> do it.', 'Otherwise, go ahead.');
  const dir = join(scratch(t, 'parent-'), 'x');
  initRepo({ dir, purpose: 'p', packFile: kitPack(t, { context }), scanner: FAKE_SCANNER, env: ENV });
  assert.match(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /Otherwise, go ahead\./);
});

test('README names the project, its purpose and owner; .gitignore keeps local env files and settings out', LIMIT, (t) => {
  const { dir } = init(t, { owner: 'The recipes team, recipes@example.com' });
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  assert.match(readme, /^# my-idea\n/);
  assert.ok(readme.includes('A tool that sorts recipes by cooking time.'));
  assert.ok(readme.includes('The recipes team, recipes@example.com'));
  assert.match(readme, /\.\/check/);
  const ignore = readFileSync(join(dir, '.gitignore'), 'utf8').split('\n');
  for (const line of ['.env', '.env.*', '!.env.example', '.claude/settings.local.json', 'CLAUDE.local.md']) assert.ok(ignore.includes(line), `.gitignore has ${line}`);
});

test('without an owner, README says to add one rather than inventing it', LIMIT, (t) => {
  const { dir } = init(t);
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /Not named yet/);
});

test('no file names a stack or AGIL Ops Hub', LIMIT, (t) => {
  const { dir } = init(t);
  for (const f of INIT_FILES) {
    const text = readFileSync(join(dir, f), 'utf8');
    assert.doesNotMatch(text, /AGIL Ops Hub|\bAOH\b/, f);
  }
  for (const manifest of ['package.json', 'go.mod', 'pyproject.toml', 'Cargo.toml', 'Dockerfile', '.devcontainer']) assert.equal(existsSync(join(dir, manifest)), false, manifest);
});

test('./check is executable, passes on the new repository and fails on a file over 1 MB', LIMIT, (t) => {
  const { dir } = init(t);
  assert.ok(statSync(join(dir, 'check')).mode & 0o100, 'check is executable');
  const run = () => spawnSync('./check', [], { cwd: dir, encoding: 'utf8', env: GIT_ENV });
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  writeFileSync(join(dir, 'big.bin'), Buffer.alloc(2 * 1024 * 1024));
  const big = run();
  assert.equal(big.status, 1);
  assert.match(big.stdout + big.stderr, /big\.bin/);
  // A name git would quote (non-ASCII, a quote, a space) is still checked.
  git(dir, 'rm', '-q', '--cached', '--ignore-unmatch', 'big.bin');
  writeFileSync(join(dir, 'big.bin'), 'small');
  for (const name of ['café.bin', 'q"uote.bin', 'big file.bin']) {
    writeFileSync(join(dir, name), Buffer.alloc(2 * 1024 * 1024));
    const r = run();
    assert.equal(r.status, 1, `${name} over 1 MB fails ./check`);
    assert.ok((r.stdout + r.stderr).includes(name), `names ${name}`);
    writeFileSync(join(dir, name), 'small');
  }
  // Ignored files are not the repository's: a large one is fine.
  writeFileSync(join(dir, '.env'), 'x'.repeat(2 * 1024 * 1024));
  git(dir, 'rm', '-q', '--cached', '--ignore-unmatch', 'big.bin');
  writeFileSync(join(dir, 'big.bin'), 'small');
  assert.equal(run().status, 0);
});

test('./check fails, not passes, when git cannot list the files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nogit-'));
  try {
    writeFileSync(join(dir, 'check'), readFileSync(join(ROOT, 'cli', 'templates', 'init', 'check.tmpl')), { mode: 0o755 });
    const r = spawnSync('sh', ['./check'], { cwd: dir, encoding: 'utf8', env: { ...GIT_ENV, GIT_CEILING_DIRECTORIES: dirname(dir) } });
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /check: passed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check is committed executable even where git ignores file modes (core.fileMode=false, as on Windows)', LIMIT, (t) => {
  const { dir } = init(t, { env: { ...ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fileMode', GIT_CONFIG_VALUE_0: 'false' } });
  assert.match(git(dir, 'ls-files', '-s', 'check'), /^100755 /);
});

test('a folder that is not empty is refused and nothing is written', LIMIT, (t) => {
  const dir = scratch(t, 'full-');
  writeFileSync(join(dir, 'notes.txt'), 'mine\n');
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: ENV }), /not empty.*agent-readiness|assess/s);
  assert.deepEqual(readdirSync(dir), ['notes.txt']);
});

test('an existing repository with commits is refused; an empty folder or a .git with no commit is fine', LIMIT, (t) => {
  const used = scratch(t, 'used-');
  git(used, 'init', '-q');
  git(used, 'commit', '-q', '--allow-empty', '-m', 'first');
  assert.throws(() => initRepo({ dir: used, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: ENV }), /already has commits/);
  const fresh = scratch(t, 'fresh-');
  git(fresh, 'init', '-q', '-b', 'trunk');
  initRepo({ dir: fresh, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: ENV });
  assert.equal(git(fresh, 'branch', '--show-current'), 'main');
  const empty = scratch(t, 'empty-');
  initRepo({ dir: empty, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: ENV });
  assert.equal(git(empty, 'rev-list', '--count', 'HEAD'), '1');
});

test('a scan that fails leaves nothing behind in a folder init made', LIMIT, (t) => {
  const dir = join(scratch(t, 'parent-'), 'x');
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: { ...ENV, FAKE_SCANNER_MODE: 'finding' } }));
  assert.equal(existsSync(dir), false);
});

test('a failure in a folder that was already there keeps the folder and its .git, and nothing else', LIMIT, (t) => {
  const dir = scratch(t, 'kept-');
  git(dir, 'init', '-q');
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: { ...ENV, FAKE_SCANNER_MODE: 'finding' } }));
  assert.deepEqual(readdirSync(dir), ['.git']);
  assert.equal(spawnSync('git', ['rev-parse', '--git-dir'], { cwd: dir, encoding: 'utf8' }).status, 0);
});

test('a second skills install over the new repository changes nothing', LIMIT, (t) => {
  const packFile = kitPack(t);
  const dir = join(scratch(t, 'parent-'), 'x');
  initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, env: ENV });
  const r = cli(['skills', 'install', '--pack', packFile, '--dir', dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /unchanged/);
  assert.doesNotMatch(r.stdout, /^installed|^updated/m);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('with no git identity, the files are left staged and the result says so', LIMIT, (t) => {
  const env = { ...ENV };
  for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete env[k];
  const home = scratch(t, 'home-');
  const dir = join(scratch(t, 'parent-'), 'x');
  const r = initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, env: { ...env, HOME: home, EMAIL: '', GIT_CONFIG_GLOBAL: join(home, 'none') } });
  assert.equal(r.committed, false);
  assert.match(r.notCommitted, /identity|user\.email|user\.name/);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.match(staged, /AGENTS\.md/);
});

test('the command: a folder and --purpose; a missing --purpose is a usage error and writes nothing', LIMIT, (t) => {
  const parent = scratch(t, 'parent-');
  const none = cli(['init', join(parent, 'a')]);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--purpose/);
  assert.equal(existsSync(join(parent, 'a')), false);
  const ok = cli(['init', join(parent, 'b'), '--purpose', 'Try an idea.', '--pack', kitPack(t)]);
  assert.equal(ok.status, 0, ok.stderr);
  for (const f of INIT_FILES) assert.match(ok.stdout, new RegExp(`^wrote ${f.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(ok.stdout, /\.\/check/);
  assert.equal(git(join(parent, 'b'), 'rev-list', '--count', 'HEAD'), '1');
});

test('the default pack is the kit\'s own registry/manifest.json', async () => {
  const { DEFAULT_PACK } = await import('../lib/init.mjs');
  assert.equal(DEFAULT_PACK, join(ROOT, 'registry', 'manifest.json'));
});
