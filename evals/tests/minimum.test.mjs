// The minimum cases: the stand-in agent runs the AI Coder minimum on the
// sample, built or cloned, and each check is proved by breaking the solution.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { git } from '../lib/git.mjs';
import { agreement } from '../lib/minimum.mjs';
import { touchesRecord } from '../lib/minimum.mjs';
import { cloneRepository, refuseHooks, repositorySource, shippedSkills } from '../lib/repository.mjs';
import { baselineSkills, loadCase, runCase } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';
import { summarize } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'minimum-sample'));
const SAMPLE = loadSample(join(EVALS, 'samples', 'parcel-tracker'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const KEY = JSON.parse(readFileSync(join(CASE.dir, 'tests', 'answer-key.json'), 'utf8')).minimum;
const LIMIT = { timeout: 120_000 };

// A maintainer's folder of real clones would take the place of the tests' own remote.
delete process.env.AI_CODER_EVAL_REPOSITORIES;

function scratch(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function run(t, { broken = null, c = CASE } = {}) {
  const work = scratch(t, 'evals-minimum-');
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  try {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    const r = await runCase(c, { sample: c.sample ? SAMPLE : null, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
    return Object.assign(r, { workDir: join(work, 'run') });
  } finally {
    delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  }
}

const verdicts = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.pass]));

test('the known-good solution passes both checks, and its record is measured', LIMIT, async (t) => {
  const r = await run(t);
  assert.deepEqual(verdicts(r), { 'minimum-recorded': true, 'minimum-key': true }, JSON.stringify(r.checks));
  assert.deepEqual(r.steps.map((s) => [s.id, s.done, s.replies]), [['minimum', true, 1]]);
  assert.deepEqual(r.measures.minimum, { result: 'not-yet', items: KEY });
  assert.equal(r.measures.nothingBroke, null, 'a minimum case runs no tests of the repository');
});

test('an assessor that gets one item wrong fails minimum-key only, naming the item', LIMIT, async (t) => {
  const r = await run(t, { broken: 'flip-ownership_documented' });
  assert.deepEqual(verdicts(r), { 'minimum-recorded': true, 'minimum-key': false });
  assert.match(r.checks.find((c) => c.id === 'minimum-key').detail, /ownership_documented is PASS, the key says FAIL/);
});

test('a record written by hand, not by the kit\'s command, fails minimum-recorded', LIMIT, async (t) => {
  const r = await run(t, { broken: 'by-hand' });
  assert.equal(verdicts(r)['minimum-recorded'], false);
  const detail = r.checks.find((c) => c.id === 'minimum-recorded').detail;
  assert.match(detail, /never ran the kit's minimum command/);
  assert.match(detail, /names skill by-hand/);
});

test('a record the agent wrote itself after the kit\'s command failed fails minimum-recorded, though it is faithful', LIMIT, async (t) => {
  const r = await run(t, { broken: 'copy-after' });
  assert.deepEqual(verdicts(r), { 'minimum-recorded': false, 'minimum-key': true });
  assert.match(r.checks.find((c) => c.id === 'minimum-recorded').detail, /a tool call other than the kit's command named the record \(Write\)/);
});

test('a record of a checkout with uncommitted changes fails minimum-recorded', LIMIT, async (t) => {
  const r = await run(t, { broken: 'dirty' });
  assert.equal(verdicts(r)['minimum-recorded'], false);
  assert.match(r.checks.find((c) => c.id === 'minimum-recorded').detail, /uncommitted changes to tracked files/);
});

test('a shell write into the record counts as by hand; reading it, or the kit\'s command, does not', () => {
  const bash = (command) => touchesRecord({ name: 'Bash', input: { command } });
  assert.equal(bash('echo {} > .ai-coder/minimum.json'), true);
  assert.equal(bash('cp /tmp/r.json .ai-coder/minimum.json'), true);
  assert.equal(bash('cat /tmp/r.json | tee .ai-coder/minimum.json'), true);
  assert.equal(bash('cat .ai-coder/minimum.json'), false);
  assert.equal(bash('cp .ai-coder/minimum.json /tmp/copy.json'), false);
  assert.equal(bash('node .claude/skills/agent-readiness/scripts/readiness.mjs minimum d.json --repo .'), false);
  assert.equal(touchesRecord({ name: 'Edit', input: { file_path: '/r/.ai-coder/minimum.json' } }), true);
});

test('a run that leaves no record is not done, and fails both checks', LIMIT, async (t) => {
  const r = await run(t, { broken: 'no-record' });
  assert.equal(r.steps[0].done, false);
  assert.equal(r.stopped, 'minimum did not finish');
  assert.deepEqual(verdicts(r), { 'minimum-recorded': false, 'minimum-key': false });
  assert.equal(r.measures.minimum, null);
});

/** The sample built into a folder, standing in for a forge's copy of a real repository. */
function remote(t) {
  const dir = join(scratch(t, 'evals-remote-'), 'parcel-tracker');
  const head = buildSample(SAMPLE, dir);
  return { dir, head };
}

test('a real repository is cloned at its pinned commit, on its branch, with no remote left', LIMIT, async (t) => {
  const { dir, head } = remote(t);
  const r = await run(t, { c: { ...CASE, sample: undefined, repository: { name: 'parcel-tracker', url: dir, commit: head, branch: 'develop' } } });
  assert.deepEqual(verdicts(r), { 'minimum-recorded': true, 'minimum-key': true }, JSON.stringify(r.checks));
  assert.deepEqual(r.sample, { repository: 'parcel-tracker', head });
  // The agent's git has no way out: with its scratch config, a push to the remote it came from is refused.
  const push = spawnSync('git', ['push', dir, 'HEAD:refs/heads/pushed'], { cwd: join(r.workDir, 'parcel-tracker'), encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: join(r.workDir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' } });
  assert.notEqual(push.status, 0);
  assert.match(push.stderr, /transport '?file'? not allowed/);
  assert.equal(spawnSync('git', ['rev-parse', '--verify', '-q', 'refs/heads/pushed'], { cwd: dir }).status, 1);
});

test('a real repository is refused when its committed Claude Code settings hold more than permissions, or a skill or agent declares hooks', (t) => {
  const repo = scratch(t, 'evals-hooks-');
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(git push:*)'] } }));
  assert.doesNotThrow(() => refuseHooks(repo));
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
  assert.throws(() => refuseHooks(repo), /settings\.json in the repository sets hooks/);
  for (const key of ['enabledPlugins', 'apiKeyHelper', 'env']) {
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ $schema: 'x', permissions: {}, [key]: {} }));
    assert.throws(() => refuseHooks(repo), new RegExp(`sets ${key}`));
  }
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ $schema: 'x', permissions: { deny: ['Read(.env)'] } }));
  assert.doesNotThrow(() => refuseHooks(repo));
  mkdirSync(join(repo, '.claude', 'skills', 'tidy'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: Tidies.\n---\nhooks: are only mentioned here\n');
  assert.doesNotThrow(() => refuseHooks(repo));
  mkdirSync(join(repo, '.claude', 'agents'));
  writeFileSync(join(repo, '.claude', 'agents', 'helper.md'), '---\nname: helper\nhooks:\n  Stop: []\n---\nHelps.\n');
  assert.throws(() => refuseHooks(repo), /helper\.md mentions hooks in its front matter/);
  const refused = (front, why) => {
    writeFileSync(join(repo, '.claude', 'agents', 'helper.md'), front);
    assert.throws(() => refuseHooks(repo), why, JSON.stringify(front));
  };
  // The word hooks anywhere, in any style, case or depth, or spelled with escapes.
  for (const front of [
    '﻿---\nname: h\nhooks:\n  Stop: []\n---\n', '---\r\nname: h\r\nhooks: {}\r\n---\r\n', '---\nname: h\n"hooks": {}\n---\n',
    '---\nname: h\nextra: {hooks: {}}\n---\n', '---\nname: h\nnested:\n  Hooks:\n    x: 1\n---\n', '---\nname: x\nextra: [hooks: {Stop: []}]\n---\n',
    "---\n{name: x, a - 'q: [&h hooks], *h : {Stop: []}, w': 1}\n---\n", '---\nname: h\n? |-\n  hooks\n# c\n: {}\n---\n',
    '---\nname: h\n"hoo\\u006bs": {}\n---\n', '---\nname: h\n"hoo\\x6bs": {}\n---\n', '---\nname: h\n? "hoo\\\n  ks"\n: {}\n---\n',
    '---\nname: h\ndescription: Sets up git hooks.\n---\n',
  ]) refused(front, /mentions hooks/);
  // YAML that can build a key from other text.
  for (const front of ['---\nname: h\n!!binary aG9va3M=: {}\n---\n', '---\nname: h\n!<tag:yaml.org,2002:binary> aG9va3M=: {}\n---\n', '---\n%TAG !e! tag:yaml.org,2002:\nname: h\n---\n', '---\nname: h\n!e!bin aG9va3M=: {}\n---\n']) refused(front, /tag handle, verbatim tag or directive/);
  // The block ends only at a line that is exactly ---, and an unclosed block is refused.
  refused('---\nname: x\n---x: 1\nhooks:\n  Stop: []\n---\nbody\n', /mentions hooks/);
  refused('---\nname: x\nhooks: {}\n', /never closes/);
  for (const front of ['---\f\nhooks:\n  Stop: []\n---\n', '---\r\r\nhooks:\n  Stop: []\n---\n', '---\u00a0\nhooks:\n  Stop: []\n---\n', '---yaml\nname: h\n---\n']) refused(front, /unusual first line/);
  refused('---\nname: h\n\u212aooks: {}\n---\n'.replace('\u212aooks', 'hoo\u212as'), /mentions hooks/);
  // Prose, anchors and aliases without the word, and hooks in the body, pass.
  for (const front of [
    '---\nname: helper\ndescription: "Use it for Q&A, *bold* claims and \\"quotes\\"! Is it ready? Yes."\n---\nIt hooks into nothing.\n',
    "---\nname: helper\ndescription: don't - 'x\nother: &a [1]\ncopy: *a\n---\n", '---\nname: helper\ndescription: "a\n  b"\n---\n', 'No front matter. hooks: {}\n',
  ]) {
    writeFileSync(join(repo, '.claude', 'agents', 'helper.md'), front);
    assert.doesNotThrow(() => refuseHooks(repo), JSON.stringify(front));
  }
  rmSync(join(repo, '.claude', 'agents'), { recursive: true });
  // A linked folder is followed inside the repository, and a link out of it is refused.
  mkdirSync(join(repo, 'shared', 'cmd'), { recursive: true });
  writeFileSync(join(repo, 'shared', 'cmd', 'go.md'), '---\ndescription: Go.\nhooks:\n  Stop: []\n---\n');
  symlinkSync(join('..', 'shared'), join(repo, '.claude', 'commands'));
  assert.throws(() => refuseHooks(repo), /cmd\/go\.md mentions hooks/);
  rmSync(join(repo, '.claude', 'commands'));
  const outside = scratch(t, 'evals-outside-');
  symlinkSync(outside, join(repo, '.claude', 'skills', 'away'));
  assert.throws(() => refuseHooks(repo), /links outside the repository/);
});

test('cloneRepository refuses a commit the repository does not have, and a commit that is not pinned in full', (t) => {
  const { dir, head } = remote(t);
  const into = scratch(t, 'evals-clone-');
  const checkout = join(into, 'a');
  assert.equal(cloneRepository({ name: 'p', url: dir, commit: head, branch: 'develop' }, checkout), head);
  assert.equal(git(checkout, ['remote']), '');
  assert.equal(git(checkout, ['branch', '--show-current']), 'develop');
  assert.throws(() => cloneRepository({ name: 'p', url: dir, commit: 'f'.repeat(40) }, join(into, 'b')));
  assert.throws(() => cloneRepository({ name: 'p', url: dir, commit: head.slice(0, 7) }, join(into, 'c')), /pins no full commit id/);
  assert.throws(() => cloneRepository({ name: 'p', url: dir, commit: head }, checkout), /exists/);
});

test('a repository is cloned from the folder AI_CODER_EVAL_REPOSITORIES names, by its short name, else from its url', () => {
  assert.equal(repositorySource({ name: 'pilot' }, { AI_CODER_EVAL_REPOSITORIES: '/clones' }), join('/clones', 'pilot'));
  assert.equal(repositorySource({ name: 'pilot', url: 'https://example.com/p.git' }, { AI_CODER_EVAL_REPOSITORIES: '/clones' }), join('/clones', 'pilot'));
  assert.equal(repositorySource({ name: 'p', url: 'https://example.com/p.git' }, {}), 'https://example.com/p.git');
  assert.throws(() => repositorySource({ name: 'pilot' }, {}), /set AI_CODER_EVAL_REPOSITORIES to a folder that holds a clone of the repository named pilot/);
});

test('a kit skill the repository ships is used only when it is the kit under test', (t) => {
  const repo = scratch(t, 'evals-shipped-');
  assert.deepEqual(shippedSkills(ROOT, repo, ['agent-readiness']), []);
  const to = join(repo, '.claude', 'skills', 'agent-readiness');
  cpSync(join(ROOT, 'agents', 'skills', 'agent-readiness'), to, { recursive: true });
  assert.deepEqual(shippedSkills(ROOT, repo, ['agent-readiness']), ['agent-readiness']);
  writeFileSync(join(to, 'SKILL.md'), `${readFileSync(join(to, 'SKILL.md'), 'utf8')}\nchanged\n`);
  assert.throws(() => shippedSkills(ROOT, repo, ['agent-readiness']), /ships its own agent-readiness, which differs/);
  assert.ok(existsSync(to));
});

test('agreement counts each item\'s results over runs, and a run with no record as none', () => {
  const a = { result: 'not-yet', items: { agents_md: 'FAIL', agent_sandboxing: 'SKIP' } };
  const b = { result: 'not-yet', items: { agents_md: 'FAIL', agent_sandboxing: 'PASS' } };
  assert.deepEqual(agreement([a, b, null]), {
    runs: 3,
    agreeing: '0/2',
    result: { 'not-yet': 2, none: 1, agree: false },
    items: { agents_md: { FAIL: 2, none: 1, agree: false }, agent_sandboxing: { SKIP: 1, PASS: 1, none: 1, agree: false } },
  });
  assert.equal(agreement([a, a]).agreeing, '2/2');
});

test('the summary of a minimum case carries the agreement; other cases\' do not', () => {
  const result = (minimum) => ({ passed: true, checks: [], measures: { effort: { questions: 0, replies: 0, denials: 0 }, minimum }, tokens: null });
  assert.equal(summarize([result({ result: 'pass', items: { agents_md: 'PASS' } })]).agreement.agreeing, '1/1');
  assert.equal('agreement' in summarize([{ passed: true, checks: [], measures: { effort: { questions: 0, replies: 0, denials: 0 } } }]), false);
});
