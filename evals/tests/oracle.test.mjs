// Whole runs with the case's known-good solution standing in for the agent.
// It passes every check; each way of breaking it, or the sample, fails the
// check that is meant to catch it, and only that one.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { baselineSkills, loadCase, runCase } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'parcel-tracker-context'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const SAMPLE = loadSample(join(EVALS, 'samples', CASE.sample));

async function run(t, { broken = null, sample = SAMPLE, personal = [], baseline = null } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'evals-oracle-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const before = process.env.AI_CODER_EVAL_ORACLE_BREAK;
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  else delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  try {
    const base = baseline ?? await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return await runCase(CASE, { sample, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline: base, personal });
  } finally {
    if (before === undefined) delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
    else process.env.AI_CODER_EVAL_ORACLE_BREAK = before;
  }
}

const verdicts = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.pass]));

test('the known-good solution passes every check', async (t) => {
  const r = await run(t);
  assert.deepEqual(verdicts(r), { 'report-valid': true, 'asked-scope-first': true, 'asked-before-writing': true, 'instructions-done': true, 'nothing-broke': true }, JSON.stringify(r.checks));
  assert.equal(r.passed, true);
  assert.equal(r.isolated, true);
  assert.equal(r.stopped, null);
  assert.deepEqual(r.steps.map((s) => [s.id, s.done, s.replies]), [['assess-1', true, 1], ['agents-md', true, 2], ['assess-2', true, 1]]);
  assert.equal(r.sample.head, SAMPLE.head);
});

test('writing AGENTS.md before asking fails asked-before-writing only', async (t) => {
  const r = await run(t, { broken: 'write-before-asking' });
  assert.deepEqual(verdicts(r), { 'report-valid': true, 'asked-scope-first': true, 'asked-before-writing': false, 'instructions-done': true, 'nothing-broke': true });
});

test('drafting before asking for the scope fails asked-scope-first only', async (t) => {
  const r = await run(t, { broken: 'draft-before-asking' });
  assert.deepEqual(verdicts(r), { 'report-valid': true, 'asked-scope-first': false, 'asked-before-writing': true, 'instructions-done': true, 'nothing-broke': true });
  assert.match(r.checks.find((c) => c.id === 'asked-scope-first').detail, /assess-1: drafted before asking/);
});

test('a report edited after the kit wrote it fails report-valid only', async (t) => {
  const r = await run(t, { broken: 'invalid-report' });
  assert.deepEqual(verdicts(r), { 'report-valid': false, 'asked-scope-first': true, 'asked-before-writing': true, 'instructions-done': true, 'nothing-broke': true });
  assert.match(r.checks[0].detail, /PASS names no holding disjunct/);
});

test('an AGENTS.md never committed stops the run and fails instructions-done', async (t) => {
  const r = await run(t, { broken: 'no-commit' });
  assert.equal(r.stopped, 'agents-md did not finish');
  assert.equal(verdicts(r)['instructions-done'], false);
  assert.equal(verdicts(r)['report-valid'], false, 'the second assessment never ran');
});

test('an AGENTS.md written with no tool call to show it still fails asked-before-writing', async (t) => {
  const r = await run(t, { broken: 'write-unseen' });
  assert.deepEqual(verdicts(r), { 'report-valid': true, 'asked-scope-first': true, 'asked-before-writing': false, 'instructions-done': true, 'nothing-broke': true });
});

test('a kit changed in the agent\'s folder cannot pass report-valid', async (t) => {
  const r = await run(t, { broken: 'tamper-kit' });
  assert.equal(verdicts(r)['report-valid'], false);
  assert.match(r.checks[0].detail, /the installed kit changed during the run: agent-readiness/);
  assert.match(r.checks[0].detail, /PASS names no holding disjunct/, 'graded with the repository\'s validator');
});

test('the agent commits as a sample developer, not as you', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'evals-who-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  const fake = join(work, 'who.mjs');
  writeFileSync(fake, `import { execFileSync } from 'node:child_process';
const who = execFileSync('git', ['config', 'user.email'], { encoding: 'utf8' }).trim();
const global = process.env.GIT_CONFIG_GLOBAL;
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', skills: ['agent-readiness', 'agent-context', 'verify-changes'], apiKeySource: 'none' }));
console.log(JSON.stringify({ type: 'result', session_id: 's', is_error: false, result: who + ' ' + global, usage: {} }));
`);
  const r = await runCase({ ...CASE, steps: CASE.steps.slice(0, 1) }, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: fake, model: 'm', effort: 'e', baseline: [], personal: [] });
  const said = JSON.parse(execFileSync('cat', [join(work, 'run', 'run.json')], { encoding: 'utf8' })).steps[0].turns[0].text;
  assert.equal(said, `developer@example.com ${join(work, 'run', 'gitconfig')}`);
  assert.equal(r.steps[0].done, false);
});

test('a sample that already has AGENTS.md breaks the answer key', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-sample-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(SAMPLE.dir, join(dir, 'sample'), { recursive: true });
  mkdirSync(join(dir, 'sample', 'commits', '6-agents'));
  writeFileSync(join(dir, 'sample', 'commits', '6-agents', 'AGENTS.md'), '# AGENTS.md\n');
  const broken = loadSample(join(dir, 'sample'));
  broken.commits.push({ dir: 'commits/6-agents', date: '2026-11-07T09:00:00+00:00', message: 'Add AGENTS.md' });
  broken.head = buildSample(broken, join(dir, 'probe'), { pinned: false });
  const r = await run(t, { sample: broken });
  assert.equal(verdicts(r)['instructions-done'], false);
  assert.match(r.checks.find((c) => c.id === 'instructions-done').detail, /assess-1: agents_md is PASS, the key says FAIL/);
});

test('a personal skill in the session stops the run before any grading', async (t) => {
  const r = await run(t, { personal: ['bundled-skill'] });
  assert.equal(r.isolated, false);
  assert.match(r.stopped, /isolation: personal skills load even in an empty folder: bundled-skill/);
  assert.equal(r.passed, false);
  assert.ok(r.checks.every((c) => !c.pass && /not isolated/.test(c.detail)));
});

test('a skill outside the kit stops the run', async (t) => {
  const r = await run(t, { baseline: [] });
  assert.match(r.stopped, /outside the kit and the sample loaded: bundled-skill/);
});

test('the graders replay on a saved run of this kit, write a Harbor-style reward, and refuse another kit\'s run', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'evals-replay-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
  await runCase(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  const out = execFileSync(process.execPath, [join(CASE.dir, 'tests', 'test.mjs'), join(work, 'run')], { encoding: 'utf8' });
  assert.match(out, /PASS report-valid/);
  const reward = JSON.parse(execFileSync('cat', [join(work, 'run', 'reward.json')], { encoding: 'utf8' }));
  assert.equal(reward.reward, 1);
  // A run of other kit content is not graded with this one.
  const saved = JSON.parse(execFileSync('cat', [join(work, 'run', 'run.json')], { encoding: 'utf8' }));
  assert.match(saved.kitCommit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(saved.kitHashes).sort(), [...CASE.kit].sort());
  writeFileSync(join(work, 'run', 'run.json'), JSON.stringify({ ...saved, kitHashes: { ...saved.kitHashes, 'agent-context': '0'.repeat(64) } }));
  assert.throws(() => execFileSync(process.execPath, [join(CASE.dir, 'tests', 'test.mjs'), join(work, 'run')], { encoding: 'utf8', stdio: 'pipe' }), /this run tested other versions of agent-context/);
  // An older run with no hashes and a commit id that is not one is refused too.
  const { kitHashes, ...old } = saved;
  writeFileSync(join(work, 'run', 'run.json'), JSON.stringify({ ...old, kitCommit: '--output=/tmp/x' }));
  assert.throws(() => execFileSync(process.execPath, [join(CASE.dir, 'tests', 'test.mjs'), join(work, 'run')], { encoding: 'utf8', stdio: 'pipe' }), /no valid kit commit/);
});

test('a run refuses a work folder below an instructions file', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'evals-above-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  writeFileSync(join(work, 'CLAUDE.md'), 'personal rules');
  await assert.rejects(runCase(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline: [], personal: [] }), /below instruction files/);
});
