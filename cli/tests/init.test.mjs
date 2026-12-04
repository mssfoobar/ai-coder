// `aikit init`: a new repository with the kit set up and no stack chosen.
// The pack comes from a scratch repository holding the kit's real
// briefing and go-no-go skills, scanned by the fake scanner.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askMissing, initFiles, initRepo, INSTALL_PATHS, kitLines, OPENSPEC_PATHS, openspecPin } from '../lib/init.mjs';
import { RECORD } from '../lib/install.mjs';
import { FAKE_SCANNER, json } from './fixtures/registry.mjs';
import { GIT_ENV, git, scratch, skillMd, sourceRepo } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AIKIT = join(ROOT, 'cli', 'bin', 'aikit.mjs');
const real = (name) => readFileSync(join(ROOT, 'agents', 'skills', name, 'SKILL.md'), 'utf8');
const ENV = { ...GIT_ENV, FAKE_SCANNER_MODE: 'clean' };
const FAKE_NPX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-openspec.mjs');
const INIT_FILES = initFiles('github');

// A pack of three own skills: the kit's two that init reads its lines from, and one more.
function kitPack(t, { context = real('briefing'), specify = real('go-no-go') } = {}) {
  const repo = sourceRepo(t, {
    'skills/briefing/SKILL.md': context,
    'skills/go-no-go/SKILL.md': specify,
    'skills/cross-check/SKILL.md': skillMd('cross-check'),
  }, 'kit-');
  const pack = {
    version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git',
    skills: ['briefing', 'go-no-go', 'cross-check'].map((name) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT' })),
  };
  const file = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(file, json(pack));
  return file;
}

const init = (t, opts = {}) => {
  const dir = opts.dir ?? join(scratch(t, 'parent-'), 'my-idea');
  return { dir, r: initRepo({ dir, purpose: 'A tool that sorts recipes by cooking time.', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV, ...opts }) };
};
const tracked = (dir) => git(dir, 'ls-files').split('\n').filter(Boolean);
const cli = (args, opts = {}) => spawnSync(process.execPath, [AIKIT, ...args], { encoding: 'utf8', env: { ...ENV, AIKIT_SCANNER: FAKE_SCANNER, AIKIT_NPX: FAKE_NPX }, ...opts });

test('the two lines init writes are still where it reads them in the kit\'s own skills', () => {
  const lines = kitLines({ context: real('briefing'), specify: real('go-no-go') });
  assert.match(lines.askFirst, /^Ask before changing anything others depend on/);
  assert.match(lines.specifyLine, /^Before changing a public contract.*`go-no-go`/);
  assert.doesNotMatch(lines.askFirst + lines.specifyLine, /\n|> /);
});

test('a missing line is an error that names the skill and the marker', () => {
  assert.throws(() => kitLines({ context: skillMd('briefing'), specify: real('go-no-go') }), /briefing.*write this sentence as it stands/);
  assert.throws(() => kitLines({ context: real('briefing'), specify: skillMd('go-no-go') }), /go-no-go.*one line in the instructions file/);
});

test('makes a repository on main with the files, the pack installed and one commit', LIMIT, (t) => {
  const { dir, r } = init(t);
  assert.equal(git(dir, 'branch', '--show-current'), 'main');
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(r.committed, true);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  const files = tracked(dir);
  for (const f of INIT_FILES) assert.ok(files.includes(f), `${f} is committed`);
  for (const s of ['briefing', 'go-no-go', 'cross-check']) assert.ok(files.includes(`.agents/skills/${s}/SKILL.md`), `${s} is installed and committed`);
  assert.ok(files.includes(`.agents/${RECORD}`));
  assert.ok(files.includes('.claude/skills'), 'Claude Code\'s link is committed');
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
  assert.equal(git(dir, 'ls-files', '-s', '.claude/skills').split(' ')[0], '120000', 'committed as a link');
  // Nothing outside the list: the templates, the installed pack and OpenSpec's set-up only.
  const extra = files.filter((f) => !INIT_FILES.includes(f) && !INSTALL_PATHS.some((p) => p.test(f)) && !OPENSPEC_PATHS.some((p) => p.test(f)));
  assert.deepEqual(extra, []);
  assert.deepEqual(r.files.sort(), [...INIT_FILES].sort());
});

test('AGENTS.md holds the purpose, the two kit lines read from the installed skills, and ./check', LIMIT, (t) => {
  const { dir } = init(t);
  const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
  const lines = kitLines({ context: real('briefing'), specify: real('go-no-go') });
  assert.ok(agents.includes('A tool that sorts recipes by cooking time.'));
  assert.ok(agents.includes(`- ${lines.askFirst}\n`));
  assert.ok(agents.includes(`- ${lines.specifyLine}\n`));
  assert.match(agents, /`\.\/check`/);
  assert.match(agents, /run the `cross-check` skill/);
  assert.doesNotMatch(agents, /verify-changes|specify-changes|agent-context/);
  assert.doesNotMatch(agents, /\{\{|\}\}/);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
});

test('init installs no skill whose SKILL.md says it was renamed: a new repository gets no pointers', LIMIT, (t) => {
  // The kit's own pointers, beside the skills they name, as the registry lists them.
  const pointers = { 'agent-context': 'briefing', 'specify-changes': 'go-no-go', 'verify-changes': 'cross-check' };
  const repo = sourceRepo(t, {
    'skills/briefing/SKILL.md': real('briefing'),
    'skills/go-no-go/SKILL.md': real('go-no-go'),
    'skills/cross-check/SKILL.md': skillMd('cross-check'),
    ...Object.fromEntries(Object.keys(pointers).map((old) => [`skills/${old}/SKILL.md`, real(old)])),
  }, 'kit-');
  const entry = (name, more = {}) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT', ...more });
  const packFile = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(packFile, json({ version: 3, name: 'kit', registry: 'https://github.com/acme/kit.git', skills: [
    ...Object.entries(pointers).map(([old, now]) => entry(old, { requires: [now] })),
    entry('briefing'), entry('go-no-go'), entry('cross-check'),
  ] }));
  const dir = join(scratch(t, 'parent-'), 'x');
  const r = initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
  assert.deepEqual(r.skills.map((s) => s.name).sort(), ['briefing', 'cross-check', 'go-no-go']);
  const installed = readdirSync(join(dir, '.agents', 'skills')).filter((n) => !n.startsWith('openspec-') && !n.startsWith('.'));
  assert.deepEqual(installed.sort(), ['briefing', 'cross-check', 'go-no-go']);
  for (const name of installed) assert.doesNotMatch(readFileSync(join(dir, '.agents', 'skills', name, 'SKILL.md'), 'utf8'), /renamed-to:/, name);
  const record = JSON.parse(readFileSync(join(dir, '.agents', RECORD), 'utf8'));
  assert.deepEqual(Object.keys(record.skills).sort(), ['briefing', 'cross-check', 'go-no-go']);
});

test('a pack that has only the old names stops init with a message that names the old skill and the file to edit', LIMIT, (t) => {
  const repo = sourceRepo(t, { 'skills/agent-context/SKILL.md': skillMd('agent-context'), 'skills/specify-changes/SKILL.md': skillMd('specify-changes') }, 'kit-');
  const packFile = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(packFile, json({ version: 2, name: 'old-kit', registry: 'https://github.com/acme/kit.git', skills: ['agent-context', 'specify-changes'].map((name) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT' })) }));
  const dir = join(scratch(t, 'parent-'), 'x');
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV }), (error) => {
    assert.match(error.message, /no briefing skill/);
    assert.match(error.message, /It has agent-context instead/);
    // It names the file the developer has to edit, and each thing that file may need.
    assert.ok(error.message.includes(`In ${packFile}, `), error.message);
    assert.match(error.message, /"uses" entry/);
    assert.match(error.message, /pull that clone/);
    assert.match(error.message, /lists agent-context itself, list briefing in its place/);
    // The rename's own commit has the new folders but not yet the registry entries: not "before the rename".
    assert.doesNotMatch(error.message, /before the rename/);
    return true;
  });
  assert.equal(existsSync(dir), false, 'nothing is left behind');
});

test('the lines come from the pack\'s skills, not from this repository', LIMIT, (t) => {
  const context = real('briefing').replace('Otherwise, just\n> do it.', 'Otherwise, go ahead.');
  const dir = join(scratch(t, 'parent-'), 'x');
  initRepo({ dir, purpose: 'p', packFile: kitPack(t, { context }), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
  assert.match(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /Otherwise, go ahead\./);
});

test('README names the project, its purpose and owner; .gitignore keeps local env files and settings out', LIMIT, (t) => {
  const { dir } = init(t, { owner: 'The recipes team, recipes@example.com' });
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  assert.match(readme, /`\.agents\/skills\/`.*\n`\.claude\/skills` is a link to it/);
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
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV }), /not empty.*agent-readiness|assess/s);
  assert.deepEqual(readdirSync(dir), ['notes.txt']);
});

test('an existing repository with commits is refused; an empty folder or a .git with no commit is fine', LIMIT, (t) => {
  const used = scratch(t, 'used-');
  git(used, 'init', '-q');
  git(used, 'commit', '-q', '--allow-empty', '-m', 'first');
  assert.throws(() => initRepo({ dir: used, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV }), /already has commits/);
  const fresh = scratch(t, 'fresh-');
  git(fresh, 'init', '-q', '-b', 'trunk');
  initRepo({ dir: fresh, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
  assert.equal(git(fresh, 'branch', '--show-current'), 'main');
  const empty = scratch(t, 'empty-');
  initRepo({ dir: empty, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
  assert.equal(git(empty, 'rev-list', '--count', 'HEAD'), '1');
});

test('a scan that fails leaves nothing behind in a folder init made', LIMIT, (t) => {
  const dir = join(scratch(t, 'parent-'), 'x');
  assert.throws(() => initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: { ...ENV, FAKE_SCANNER_MODE: 'finding' } }));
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
  initRepo({ dir, purpose: 'p', packFile, scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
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
  const r = initRepo({ dir, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: { ...env, HOME: home, EMAIL: '', GIT_CONFIG_GLOBAL: join(home, 'none') } });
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
  const ok = cli(['init', join(parent, 'b'), '--purpose', 'Try an idea.', '--yes', '--pack', kitPack(t)]);
  assert.equal(ok.status, 0, ok.stderr);
  for (const f of INIT_FILES) assert.match(ok.stdout, new RegExp(`^wrote ${f.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(ok.stdout, /\.\/check/);
  assert.equal(git(join(parent, 'b'), 'rev-list', '--count', 'HEAD'), '1');
});

test('the default pack is the kit\'s own registry/manifest.json', async () => {
  const { DEFAULT_PACK } = await import('../lib/init.mjs');
  assert.equal(DEFAULT_PACK, join(ROOT, 'registry', 'manifest.json'));
});

test('the forge puts the templates and CI: github in .github with a workflow that runs ./check, none in docs with no CI', LIMIT, (t) => {
  const { dir: gh } = init(t);
  const files = tracked(gh);
  for (const f of ['.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/work-item.md', '.github/workflows/check.yml', '.github/dependabot.yml']) assert.ok(files.includes(f), f);
  const ci = readFileSync(join(gh, '.github/workflows/check.yml'), 'utf8');
  assert.match(ci, /run: \.\/check/);
  for (const uses of ci.match(/uses: \S+/g)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned by commit`);
  assert.match(readFileSync(join(gh, '.github/ISSUE_TEMPLATE/work-item.md'), 'utf8'), /^---\nname: Work item\n/);
  assert.match(readFileSync(join(gh, 'AGENTS.md'), 'utf8'), /`\.github\/pull_request_template\.md`/);
  const none = join(scratch(t, 'parent-'), 'y');
  const r = initRepo({ dir: none, purpose: 'p', forge: 'none', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV });
  const noneFiles = tracked(none);
  assert.deepEqual(r.files.sort(), initFiles('none').sort());
  assert.ok(noneFiles.includes('docs/pull-request-template.md'));
  assert.ok(noneFiles.includes('docs/work-item-template.md'));
  assert.equal(noneFiles.some((f) => f.startsWith('.github/')), false);
  assert.match(readFileSync(join(none, 'AGENTS.md'), 'utf8'), /`docs\/pull-request-template\.md`/);
  assert.match(readFileSync(join(none, 'README.md'), 'utf8'), /`docs\/work-item-template\.md`/);
  assert.doesNotMatch(readFileSync(join(none, 'docs/work-item-template.md'), 'utf8'), /^---/);
  assert.throws(() => initRepo({ dir: join(scratch(t, 'parent-'), 'z'), purpose: 'p', forge: 'gitlab', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: ENV }), /github or none/);
});

test('the pull-request template asks what changed, why, how it was checked and what was not', LIMIT, (t) => {
  const { dir } = init(t);
  const text = readFileSync(join(dir, '.github/pull_request_template.md'), 'utf8');
  for (const h of ['## What changed', '## Why', '## How it was checked', '## Not checked']) assert.ok(text.includes(h), h);
});

test('.claude/settings.json denies reading any .env file and asks before git push', LIMIT, (t) => {
  const { dir } = init(t);
  const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));
  // Every .env file at any depth, anchored by the leading / at the folder the session starts in
  // (the repository's root, normally), not at whatever folder is current.
  assert.deepEqual(settings.permissions.deny, ['Read(/**/.env)', 'Read(/**/.env.*)']);
  assert.deepEqual(settings.permissions.ask, ['Bash(git push:*)']);
});

test('OpenSpec runs at the version the installed go-no-go pins, as the skill gives it, with usage counts off', LIMIT, (t) => {
  const log = join(scratch(t, 'log-'), 'npx.jsonl');
  const { dir, r } = init(t, { env: { ...ENV, FAKE_OPENSPEC_LOG: log } });
  const pin = openspecPin(real('go-no-go'));
  assert.equal(r.openspec, pin);
  const [call] = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(call.args, ['-y', `@fission-ai/openspec@${pin}`, 'init', '--tools', 'claude', '--scope', 'project', '--profile', 'core', '--no-animation']);
  assert.equal(call.telemetry, '0');
  const files = tracked(dir);
  assert.ok(files.includes('openspec/config.yaml'));
  assert.ok(files.includes('.agents/skills/openspec-explore/SKILL.md'), 'OpenSpec\'s skill is in the shared folder');
  assert.ok(!files.some((f) => f.startsWith('.claude/skills/')), 'and no per-skill link: .claude/skills is the one link');
});

test('--no-openspec skips it; a failing OpenSpec set-up leaves nothing behind', LIMIT, (t) => {
  const log = join(scratch(t, 'log-'), 'npx.jsonl');
  const { dir, r } = init(t, { openspec: false, env: { ...ENV, FAKE_OPENSPEC_LOG: log } });
  assert.equal(r.openspec, null);
  assert.equal(existsSync(log), false);
  assert.equal(existsSync(join(dir, 'openspec')), false);
  const failing = join(scratch(t, 'parent-'), 'f');
  assert.throws(() => initRepo({ dir: failing, purpose: 'p', packFile: kitPack(t), scanner: FAKE_SCANNER, npx: FAKE_NPX, env: { ...ENV, FAKE_OPENSPEC_MODE: 'fail' } }), /OpenSpec's set-up failed.*--no-openspec/s);
  assert.equal(existsSync(failing), false);
});

test('the OpenSpec pin is read from the skill; a skill that drops it is an error', () => {
  assert.match(openspecPin(real('go-no-go')), /^\d+\.\d+\.\d+$/);
  assert.throws(() => openspecPin(skillMd('go-no-go')), /no longer pins/);
});

test('on a terminal, init asks for purpose, forge and owner in that order, skipping what a flag gave', async () => {
  const asked = [];
  const answers = ['', 'Sort recipes.', 'gitlab', '', 'Ana, ana@example.com'];
  const got = await askMissing({}, async (q) => { asked.push(q); return answers.shift(); });
  assert.deepEqual(got, { purpose: 'Sort recipes.', forge: 'github', owner: 'Ana, ana@example.com' });
  assert.equal(asked.length, 5, 'an empty purpose and an unknown forge are asked again');
  assert.match(asked[0], /What is this repository for/);
  assert.match(asked[2], /github or none/);
  assert.match(asked[4], /Who owns it/);
  const some = [];
  const partly = await askMissing({ purpose: 'x', forge: 'none' }, async (q) => { some.push(q); return ''; });
  assert.deepEqual(some.length, 1);
  assert.equal(partly.forge, 'none');
});

test('the command: --forge must be github or none; off a terminal nothing is asked', LIMIT, (t) => {
  const parent = scratch(t, 'parent-');
  const wrong = cli(['init', join(parent, 'a'), '--purpose', 'p', '--forge', 'gitlab']);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /--forge is github or none/);
  const none = cli(['init', join(parent, 'b'), '--purpose', 'p', '--forge', 'none', '--no-openspec', '--pack', kitPack(t)], { input: '' });
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /Point your CI at \.\/check/);
  assert.match(none.stdout, /OpenSpec is not set up/);
  assert.equal(existsSync(join(parent, 'b', 'openspec')), false);
});
