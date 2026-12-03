// The minimum cases: the stand-in agent runs the AI Coder minimum on the
// sample, built or cloned, and each check is proved by breaking the solution.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { git } from '../lib/git.mjs';
import { agreement } from '../lib/minimum.mjs';
import { cloneRepository, repositorySource, shippedSkills } from '../lib/repository.mjs';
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
    return await runCase(c, { sample: c.sample ? SAMPLE : null, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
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
