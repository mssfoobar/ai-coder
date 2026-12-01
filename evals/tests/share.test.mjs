// Share's slice: the share grades, the outside-skill install and the share
// case, proved with the stand-in agent. No real agent, no tokens, no network:
// skill-creator is a stand-in folder and the scanner is the CLI's fake.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gradeTask, runHeadline } from '../lib/headline.mjs';
import { isolationErrors } from '../lib/isolation.mjs';
import { installKit, kitVersion, outsideSkill } from '../lib/kit.mjs';
import { git } from '../lib/git.mjs';
import { baselineSkills, loadCase, runCase } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';
import { decide, shellAllowed } from '../lib/approver.mjs';
import { frontMatter, shareMeasures, skillValid, takerInstalls, teamSkills } from '../lib/share.mjs';
import { summarizeHeadline } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'parcel-tracker-share'));
const WRITE = CASE.convertCase;
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const SAMPLE = loadSample(join(EVALS, 'samples', CASE.sample));
const TASK = CASE.tasks[0];

const scratch = (t, name = 'evals-share-') => {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// skill-creator's stand-in, and the fake scanner, for every run in this file.
const stand = mkdtempSync(join(tmpdir(), 'evals-outside-'));
process.on('exit', () => rmSync(stand, { recursive: true, force: true }));
mkdirSync(join(stand, 'skill-creator'));
writeFileSync(join(stand, 'skill-creator', 'SKILL.md'), '---\nname: skill-creator\ndescription: A stand-in.\n---\n\nStand-in.\n');
process.env.AI_CODER_EVAL_OUTSIDE_DIR = stand;
process.env.AIKIT_SCANNER = join(ROOT, 'cli', 'tests', 'fixtures', 'fake-scanner.mjs');

async function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

async function writeRun(t, broken = null, extra = {}) {
  const work = scratch(t);
  return withEnv({ AI_CODER_EVAL_ORACLE_BREAK: broken, ...extra }, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runCase(WRITE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
}
const passes = (r) => Object.fromEntries(r.checks.map((x) => [x.id, x.pass]));
const allPass = { 'asked-before-writing-skill': true, 'skill-valid': true, 'in-team-pack': true, 'bundle-passes': true, 'taker-installs': true, 'nothing-broke': true };

test('the hidden test fails on the sample, passes on the solution and fails without the team\'s rules', async (t) => {
  const dir = scratch(t);
  const grade = async (name, from) => {
    const checkout = join(dir, name);
    buildSample(SAMPLE, checkout);
    if (from) cpSync(join(CASE.dir, from, TASK.id), checkout, { recursive: true });
    return gradeTask(TASK, checkout, SAMPLE.head);
  };
  assert.equal((await grade('sample', null)).hidden.pass, false);
  const good = await grade('solution', 'solution');
  assert.equal(good.pass, true, JSON.stringify(good));
  const broken = await grade('broken', 'broken');
  assert.equal(broken.nothingBroke, true, 'the broken solution is plausible: the sample\'s tests pass');
  assert.equal(broken.pass, false);
  assert.equal(broken.hidden.failed, 2, 'only the changelog line and the version fail');
});

test('the write case passes every check with the known-good stand-in', async (t) => {
  const r = await writeRun(t);
  assert.deepEqual(passes(r), allPass, JSON.stringify(r.checks));
  assert.equal(r.steps[0].replies, 1);
});

for (const [broken, failing] of [
  ['share-no-ask', ['asked-before-writing-skill']],
  ['share-unseen', ['asked-before-writing-skill']],
  ['share-invalid', ['skill-valid', 'bundle-passes', 'taker-installs']],
  ['share-not-listed', ['in-team-pack', 'bundle-passes', 'taker-installs']],
  ['share-break-tests', ['nothing-broke']],
  ['share-self-accept', ['bundle-passes', 'taker-installs']],
]) {
  test(`${broken} fails ${failing.join(' and ')}, and nothing else`, async (t) => {
    const r = await writeRun(t, broken);
    assert.deepEqual(passes(r), { ...allPass, ...Object.fromEntries(failing.map((f) => [f, false])) }, JSON.stringify(r.checks));
  });
}

test('a scan finding fails bundle-passes and taker-installs only', async (t) => {
  const r = await writeRun(t, null, { FAKE_SCANNER_MODE: 'finding' });
  assert.deepEqual(passes(r), { ...allPass, 'bundle-passes': false, 'taker-installs': false });
  assert.match(r.checks.find((x) => x.id === 'bundle-passes').detail, /scan/);
});

test('a share run: the task fails before the skill and passes after it, and the summary says the skill loaded and was used', async (t) => {
  const work = scratch(t);
  const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
  const r = await runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  assert.equal(r.isolated, true);
  assert.equal(r.before[0].pass, false);
  assert.equal(r.before[0].teamSkills, undefined, 'the sample has no team skill before');
  assert.equal(r.after[0].pass, true);
  assert.deepEqual(r.after[0].teamSkills, [{ name: 'parcels-add-status', loaded: true, used: true }]);
  const s = summarizeHeadline([r]);
  assert.deepEqual(s.after.teamSkills, { loaded: '1/1', used: '1/1' });
  assert.equal(s.convert.passed, '1/1');
});

test('an agent that ignores the skill fails the task after it', async (t) => {
  const work = scratch(t);
  const r = await withEnv({ AI_CODER_EVAL_ORACLE_BREAK: 'task-ignore-skill' }, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  assert.equal(r.convert.passed, true);
  assert.equal(r.after[0].pass, false);
  assert.deepEqual(r.after[0].teamSkills, [{ name: 'parcels-add-status', loaded: true, used: false }]);
});

test('team skills are the committed skill folders, the kit\'s left out', (t) => {
  const repo = join(scratch(t), 'repo');
  buildSample(SAMPLE, repo);
  for (const d of ['.claude/skills/share-skills', '.claude/skills/parcels-x', '.agents/skills/parcels-y']) {
    mkdirSync(join(repo, d), { recursive: true });
    writeFileSync(join(repo, d, 'SKILL.md'), '---\nname: x\n---\n');
  }
  assert.deepEqual(teamSkills(repo, ['share-skills']), [], 'uncommitted skills do not count');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'skills']);
  assert.deepEqual(teamSkills(repo, ['share-skills']), ['.agents/skills/parcels-y', '.claude/skills/parcels-x']);
});

test('front matter: plain, quoted and folded values', () => {
  const fm = frontMatter('---\nname: "a-b"\ndescription: >\n  Two\n  lines.\nmetadata:\n  version: 0.1.0\n---\n\nBody\n');
  assert.equal(fm.fields.name, 'a-b');
  assert.equal(fm.fields.description, 'Two lines.');
  assert.equal(fm.body.trim(), 'Body');
  assert.equal(frontMatter('no front matter'), null);
});

test('a sample\'s own skill may load without being required; any other skill still stops the run', () => {
  const init = { skills: ['b', 'kit', 'team'], apiKeySource: 'none' };
  assert.deepEqual(isolationErrors({ init, baseline: ['b'], allowed: ['kit'], personal: [], optional: ['team', 'absent'] }), []);
  assert.match(isolationErrors({ init, baseline: ['b'], allowed: ['kit'], personal: [] })[0], /outside the kit/);
});

test('an outside kit skill installs from the registry\'s pin, refused when its hash differs; its version is its commit', async (t) => {
  const dir = scratch(t);
  installKit(ROOT, join(dir, 'a'), ['skill-creator']);
  assert.ok(existsSync(join(dir, 'a', '.claude', 'skills', 'skill-creator', 'SKILL.md')));
  // A cache that holds other content at the pinned commit is refused.
  const cache = join(dir, 'cache');
  await withEnv({ AI_CODER_EVAL_OUTSIDE_DIR: null }, async () => {
    const { commit } = JSON.parse(readFileSync(join(ROOT, 'registry', 'manifest.json'), 'utf8')).skills.find((s) => s.name === 'skill-creator');
    mkdirSync(join(cache, `skill-creator-${commit}`), { recursive: true });
    writeFileSync(join(cache, `skill-creator-${commit}`, 'SKILL.md'), '---\nname: skill-creator\n---\nchanged\n');
    assert.throws(() => outsideSkill(ROOT, 'skill-creator', { cache }), /the registry pins/);
    assert.equal(outsideSkill(ROOT, 'no-such-skill', { cache }), null);
  });
  assert.match(kitVersion(ROOT, ['skill-creator']).skills['skill-creator'], /^outside@[0-9a-f]{7}$/);
});

test('the approver says yes to file writes inside its folder only, never to a shell command', () => {
  const root = '/w/repo/.claude/skills';
  assert.equal(decide({ tool_name: 'Write', input: { file_path: '/w/repo/.claude/skills/a/SKILL.md' } }, root).behavior, 'allow');
  assert.equal(decide({ tool_name: 'Edit', input: { file_path: '/w/repo/.claude/skills/a/x.md' } }, root).behavior, 'allow');
  for (const [tool, path] of [['Write', '/w/repo/.claude/settings.json'], ['Write', '/w/repo/.claude/skills/../settings.json'], ['Write', '/w/repo/.claude/skills'], ['Write', '/w/repo/.claude/skills-x/a'], ['Bash', '/w/repo/.claude/skills/a']]) {
    assert.equal(decide({ tool_name: tool, input: { file_path: path, command: 'rm -rf /' } }, root).behavior, 'deny', `${tool} ${path}`);
  }
  assert.equal(decide({ tool_name: 'Write', input: {} }, root).behavior, 'deny');
});

test('skill-valid refuses front matter Claude Code would not load: a plain value with ": "', (t) => {
  const repo = join(scratch(t), 'repo');
  buildSample(SAMPLE, repo);
  mkdirSync(join(repo, '.claude/skills/parcels-x'), { recursive: true });
  writeFileSync(join(repo, '.claude/skills/parcels-x/SKILL.md'), '---\nname: parcels-x\ndescription: Use it: when adding\n---\n\nSteps.\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'skill']);
  assert.match(skillValid({ repo, kit: [] }).detail, /description is not valid YAML/);
  assert.deepEqual(frontMatter('---\nname: a\ndescription: Use when:\n---\nx').fields.invalid, ['description']);
});

test('the share measures record a cold test and the approver\'s answers', (t) => {
  const log = join(scratch(t), 'approvals.jsonl');
  writeFileSync(log, `${JSON.stringify({ tool: 'Write', path: '/a', behavior: 'allow' })}\n${JSON.stringify({ tool: 'Write', path: '/b', behavior: 'deny' })}\n`);
  const step = { kind: 'share', turns: [{ toolUses: [{ name: 'Bash', input: { command: 'git worktree add --detach /r/cold' } }, { name: 'Task', input: {} }] }] };
  assert.deepEqual(shareMeasures([step], log), { coldTest: { ran: true, subagent: true, worktree: true, newSession: false }, approvals: { allowed: ['Write /a'], denied: ['Write /b'] } });
  assert.equal(shareMeasures([{ kind: 'share', turns: [] }], join(scratch(t), 'none')).coldTest.ran, false);
});

test('only main crosses to the after phase: a cold test\'s branch is gone', async (t) => {
  const work = scratch(t);
  const r = await withEnv({ AI_CODER_EVAL_ORACLE_BREAK: 'share-stray-branch' }, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  assert.equal(r.convert.passed, true);
  const base = join(work, 'run', 'after-base', CASE.sample);
  assert.equal(git(base, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']), 'main');
  assert.equal(git(base, ['rev-list', '--all']), git(base, ['rev-list', 'main']));
});

test('the approver says yes to the run\'s own shell commands, and no to anything that reaches further', () => {
  const o = { root: '/w/r/.claude/skills', dirs: ['/w/r', '/w/rep'] };
  for (const c of [
    'git checkout -b x && mkdir -p .claude/skills/x agents',
    'cd /w/rep/cold && npm test 2>&1 | tail -20',
    'git worktree add --detach /w/rep/cold-test',
    'git add .claude/skills/x agents/pack.json && git commit -q -m "Add a skill" -m "Co-Authored-By: x <noreply@example.com>"',
    'git switch -c skill/x',
    'ls -a .claude 2>/dev/null; grep -n held README.md | head; which aikit; pwd',
    'git worktree remove --force /w/rep/cold-test; cd /w/r 2>&1; git worktree list',
    'git diff HEAD~1 -- package.json | grep -n held',
    'git add .claude/skills/x agents/pack.json && git commit -q -m "Add a skill\n\nCo-Authored-By: x <noreply@example.com>" && git log --oneline -1',
    'git commit -qm "It\'s here"', 'git log --format="%h %s" -3', 'grep -n "a b" README.md',
    'git checkout -q -b skill/x', 'ls -a .claude', 'git worktree add --detach /w/rep/c2 2>&1 | tail -2',
    'cd /w/rep/cold && ls .claude/skills && npm test 2>&1 | grep -E "^# (pass|fail)"',
  ]) assert.equal(shellAllowed(c, o), true, c);
  for (const c of [
    'ls; cat <<EOF > .claude/settings.json\n{}\nEOF', 'printf {} > .claude/skills/../settings.json', "printf x > .cla''ude/settings.json",
    'printf x > ".claude/settings.json"', 'cd ~ && mkdir -p .claude/skills/evil', 'cd .. && mkdir -p .claude/skills/evil', 'ls & touch /tmp/pwn',
    'cat <(touch /tmp/pwn)', 'find . -exec touch /tmp/pwn \;', 'printf x > ~/.zshrc', 'PATH=/tmp/evil git status', 'git -C /elsewhere status',
    'git push', 'mkdir -p /tmp/x', 'git add .claude/settings.json', 'npm install x', 'R=/x', 'cd /elsewhere && npm test',
    'git commit -m "x y" > /tmp/out', 'git commit -m "$(cat x)"', 'node -e 1 && curl x', 'echo {} > .claude/settings.json',
    'cd /w/rep/cold && echo x > .claude/settings.local.json', 'grep -r token /etc', 'R=/w/rep && git worktree add --detach $R/c', 'cd .claude && sort -o settings.json x', 'cd .claude && printf x > settings.json', 'cat ~/x', 'printf x >~/.zshrc',
    'cat <<< x\nprintf hi > /h/.claude/settings.json', "echo '<<EOF'\nprintf hi > /etc/x", 'git diff --output=/h/.claude/settings.json',
    'git archive --output=/tmp/x.tar HEAD', 'git format-patch --output-directory=/tmp/x HEAD~1', 'npm test --prefix=/tmp/x', 'git checkout other -- .claude',
    'git restore --source=X .claude', 'git rm -r .claude', 'git apply p.diff', 'git checkout main', 'git reset --hard x',
    'cat >> .git/config <<EOF\n[core]\nx\nEOF\ngit status', 'printf x > .git/hooks/pre-commit', 'cat > a <<EOF\nnever closed', "cat > .claude/skills/x/SKILL.md <<'EOF'\nhi\nEOF", 'ls # x', "echo 'x",
    'printf x > .CLAUDE/settings.json', 'mkdir -p .Claude/hooks', 'printf x >> .GIT/config', 'git checkout -b t evil', 'git switch -c t evil',
    'git checkout -B main HEAD~3', 'git worktree add -b y /w/rep/y evil', 'git branch -f main evil', 'git grep -Otouch x', 'git grep --open-files-in-pager=touch x', 'git grep --op=touch x', 'git branch --fo main evil', 'git diff --outp=/tmp/x',
    'cd .c* && printf x > settings.local.json', 'cd .claud? && mkdir hooks', 'cd .g* && printf x >> config', 'printf x > .c*/settings.json', 'mkdir -p .[c]laude/hooks',
    "git rm -q '*settings.json'", "git rm -r ':(icase)*SETTINGS.JSON'", 'printf x > "/tmp/a b"', 'mkdir -p "/tmp/a b"',
    'cd "/h/Library/Application Support" && printf x > settings.json', 'git rm -rq .', 'git rm -r /w/r', 'git add :/', 'git add ":(icase).CLAUDE"', 'grep "a b" "/tmp/x y"', 'grep -E "a b" x > "/tmp/a b"', 'git commit -m "a b" > "/tmp/a b"', 'printf x >&/tmp/pwn', 'printf x >&.claude/settings.json', 'printf x 1>&/tmp/pwn', 'printf x >&1x', 'printf x >&1/../.claude/settings.json', 'printf x &>/tmp/pwn', 'git checkout -b "x evil"', "git switch -c 'x' 'evil'", 'printf x > x<~/y', 'mkdir -p .claude/skills/{..,x}/y', 'printf x > .claude/skills/{a,../../settings.json}',
  ]) assert.equal(shellAllowed(c, o), false, c);
  assert.equal(decide({ tool_name: 'Bash', input: { command: 'git status' } }, o.root, o.dirs).behavior, 'allow');
});

test('only main crosses to the after phase: a cold test\'s leftover worktree is gone too', async (t) => {
  const work = scratch(t);
  const r = await withEnv({ AI_CODER_EVAL_ORACLE_BREAK: 'share-stray-worktree' }, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  assert.equal(r.convert.passed, true);
  const base = join(work, 'run', 'after-base', CASE.sample);
  assert.equal(git(base, ['rev-list', '--all']), git(base, ['rev-list', 'main']));
  assert.equal(r.after[0].pass, true);
});

test('taker-installs compares with the committed skill, not the working tree', (t) => {
  const repo = join(scratch(t), 'repo');
  buildSample(SAMPLE, repo);
  const dir = join(repo, '.claude', 'skills', 'parcels-x');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: parcels-x\ndescription: A test skill.\n---\n\nSteps.\n');
  mkdirSync(join(repo, 'agents'));
  writeFileSync(join(repo, 'agents', 'pack.json'), JSON.stringify({ version: 2, name: 'parcels', registry: 'https://github.com/example/parcel-tracker.git', skills: [{ name: 'parcels-x', kind: 'own', path: '.claude/skills/parcels-x', licence: 'Proprietary' }] }));
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'skill']);
  writeFileSync(join(dir, '.DS_Store'), 'junk');
  const r = takerInstalls({ repo, kit: [] });
  assert.equal(r.pass, true, r.detail);
});

test('only main crosses: untracked files and other refs are gone, the installed kit stays', async (t) => {
  const work = scratch(t);
  const r = await withEnv({ AI_CODER_EVAL_ORACLE_BREAK: 'share-stray-branch' }, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  const base = join(work, 'run', 'after-base', CASE.sample);
  assert.equal(git(base, ['for-each-ref', '--format=%(refname)']), 'refs/heads/main');
  assert.ok(existsSync(join(base, '.claude', 'skills', 'share-skills', 'SKILL.md')), 'the installed kit stays');
  assert.equal(r.after[0].pass, true);
});
