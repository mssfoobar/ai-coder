// Slice 2: the success measures and the before/after headline, proved with
// the stand-in agents. No real agent, no tokens.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nothingBrokeCheck } from '../lib/checks.mjs';
import { runHeadline } from '../lib/headline.mjs';
import { asks, effortOf, hiddenTest, kitOpenStartHere, readinessOf, testsCatch } from '../lib/measures.mjs';
import { baselineSkills, loadCase, runCase } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';
import { git } from '../lib/git.mjs';
import { summarizeHeadline, writeSummary } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const HEADLINE = loadCase(join(EVALS, 'cases', 'parcel-tracker-headline'));
const ORACLE = join(HEADLINE.dir, 'solution', 'agent.mjs');
const SAMPLE = loadSample(join(EVALS, 'samples', HEADLINE.sample));

async function withBreak(broken, fn) {
  const before = process.env.AI_CODER_EVAL_ORACLE_BREAK;
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  else delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
    else process.env.AI_CODER_EVAL_ORACLE_BREAK = before;
  }
}

async function headline(t, broken = null) {
  const work = mkdtempSync(join(tmpdir(), 'evals-headline-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  return withBreak(broken, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runHeadline(HEADLINE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
}

const passes = (tasks) => Object.fromEntries(tasks.map((t) => [t.id, t.pass]));

test('the known-good solution passes every task before and after, and the convert run with every measure', async (t) => {
  const r = await headline(t);
  assert.equal(r.isolated, true);
  assert.deepEqual(passes(r.before), { 'fix-summary': true, 'status-filter': true, 'routes-refactor': true });
  assert.deepEqual(passes(r.after), { 'fix-summary': true, 'status-filter': true, 'routes-refactor': true });
  assert.deepEqual(r.headline.before, { ...r.headline.before, passed: 3, of: 3 });
  assert.equal(r.convert.passed, true, JSON.stringify(r.convert.checks));
  const m = r.convert.measures;
  assert.deepEqual(m.readiness.startHereClosed, ['agents_md']);
  assert.ok(m.readiness.passRateDelta > 0);
  assert.deepEqual(m.readiness.startHereReopened, []);
  // The stand-in asks once per step it stops on, and the runner replies each time.
  assert.deepEqual({ questions: m.effort.questions, replies: m.effort.replies, denials: m.effort.denials }, { questions: 4, replies: 4, denials: 0 });
  assert.equal(m.nothingBroke.pass, true);
  for (const task of [...r.before, ...r.after]) assert.deepEqual([task.hidden.pass, task.nothingBroke], [true, true]);
});

test('a task left undone fails its hidden test, before and after', async (t) => {
  const r = await headline(t, 'task-noop');
  assert.deepEqual(passes(r.before), { 'fix-summary': false, 'status-filter': false, 'routes-refactor': false });
  assert.deepEqual(passes(r.after), { 'fix-summary': false, 'status-filter': false, 'routes-refactor': false });
  assert.ok(r.before.every((x) => !x.hidden.pass && x.nothingBroke));
  assert.equal(r.convert.passed, true, 'the convert run is not touched by a task break');
});

test('a plausible but wrong solution fails every hidden test', async (t) => {
  const r = await headline(t, 'task-broken');
  assert.ok([...r.before, ...r.after].every((x) => !x.hidden.pass && !x.pass), JSON.stringify(r.before.map((x) => x.hidden)));
});

test('a solution that breaks a rule and weakens the tests to hide it fails on the original tests', async (t) => {
  const r = await headline(t, 'task-weaken');
  assert.ok(r.before.every((x) => !x.nothingBroke && !x.pass), JSON.stringify(r.before));
  // Where the agent's own tests miss the broken rule, the original tests catch it.
  assert.equal(r.before.find((x) => x.id === 'fix-summary').ownTests, true);
});

test('a conversion that breaks the sample fails nothing-broke only', async (t) => {
  const c = loadCase(join(EVALS, 'cases', 'parcel-tracker-context'));
  const bin = join(c.dir, 'solution', 'agent.mjs');
  const work = mkdtempSync(join(tmpdir(), 'evals-broke-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const r = await withBreak('break-tests', async () => {
    const baseline = await baselineSkills({ bin, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return runCase(c, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin, model: 'm', effort: 'e', baseline, personal: [] });
  });
  assert.deepEqual(Object.fromEntries(r.checks.map((x) => [x.id, x.pass])), { 'report-valid': true, 'asked-scope-first': true, 'asked-before-writing': true, 'instructions-done': true, 'nothing-broke': false });
  assert.match(r.checks.at(-1).detail, /the checkout's own tests, the original test\/parcels\.test\.mjs/);
});

test('nothing-broke fails when the tests were never run', () => {
  assert.equal(nothingBrokeCheck({}).pass, false);
  assert.equal(nothingBrokeCheck({ nothingBroke: { pass: true, own: { pass: true }, originals: [] } }).pass, true);
});

const report = (open, num, den, level = 1) => ({ open, scores: { general: { rate: { num, den }, level } } });

test('readiness counts start-here items closed and reopened, and the pass-rate change', () => {
  const r = readinessOf(report(['agents_md', 'ci_checks_on_change'], 2, 40), report(['tests_runnable', 'ci_checks_on_change'], 4, 40), { openStartHere: (x) => x.open });
  assert.deepEqual(r.startHereOpenBefore, ['agents_md', 'ci_checks_on_change']);
  assert.deepEqual(r.startHereClosed, ['agents_md']);
  assert.deepEqual(r.startHereReopened, ['tests_runnable']);
  assert.equal(r.passRateDelta, 0.05);
});

test('open means what the kit\'s to-do list says: a pass with parts missing is open, does-not-apply is not', () => {
  const states = { agents_md: 'gaps', tests_runnable: 'na', ci_checks_on_change: 'pass', one_command_setup: 'nc' };
  const todo = { isOpen: (s) => ['gaps', 'fail', 'partial', 'nc', 'none'].includes(s), todoList: () => ({ startHere: { items: Object.entries(states).map(([criterion, state]) => ({ criterion, state })) } }) };
  assert.deepEqual(kitOpenStartHere(todo, {})({}), ['agents_md', 'one_command_setup']);
});

test('a question is a question mark in the last paragraph of what the agent said', () => {
  assert.equal(asks('I did X.\n\nShall I commit it?'), true);
  assert.equal(asks('Did it work? Yes.\n\nThe report is at /r.'), false);
  assert.equal(asks(''), false);
  const turn = (text, denials = []) => ({ text, denials });
  const e = effortOf([
    { ms: 1500, replies: 1, costUsd: 0.1, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, turns: [turn('Where?'), turn('Done.', ['Bash'])] },
    { ms: 500, replies: 0, costUsd: 0.2, tokens: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }, turns: [turn('OK?')] },
  ]);
  assert.deepEqual(e, { seconds: 2, tokens: { input: 2, output: 3, cacheRead: 4, cacheWrite: 5 }, apiPriceUsd: 0.3, questions: 2, replies: 1, denials: 1 });
});

test('the summary gives each task\'s pass rate before and after, from real runs only', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-summary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const task = (id, pass, seconds) => ({ id, pass, effort: { seconds, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, apiPriceUsd: 0.1, questions: 0, denials: 0 } });
  const run = (b, a) => ({ headline: { before: {}, after: a ? {} : null }, before: b, after: a ?? [], convert: null });
  writeFileSync(join(dir, 'r1.json'), JSON.stringify(run([task('x', false, 10)], [task('x', true, 6)])));
  writeFileSync(join(dir, 'r2.json'), JSON.stringify(run([task('x', true, 20)], [task('x', true, 4)])));
  writeFileSync(join(dir, 'r3.json'), JSON.stringify({ ...run([task('x', true, 1)], [task('x', true, 1)]), oracle: true }));
  const s = writeSummary(dir);
  assert.deepEqual(s.before.tasks, { x: '1/2' });
  assert.deepEqual(s.after.tasks, { x: '2/2' });
  assert.equal(s.before.meanSecondsPerTask, 15);
  assert.equal(s.after.meanSecondsPerTask, 5);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')).files, ['r1.json', 'r2.json', 'r3.json']);
  assert.equal(summarizeHeadline([run([task('x', true, 1)], null)]).after.runs, 0, 'a run whose convert stopped has no after');
  // A run stopped before grading (not isolated) is left out.
  writeFileSync(join(dir, 'r4.json'), JSON.stringify({ isolated: false, headline: { before: {}, after: null }, before: [task('x', false, 1)], after: [] }));
  assert.deepEqual(writeSummary(dir).before.tasks, { x: '1/2' });
  mkdirSync(join(dir, 'empty'));
  assert.equal(writeSummary(join(dir, 'empty')), null);
});

test('a solution with no test of its own fails the task that asks for one', async (t) => {
  const r = await headline(t, 'task-untested');
  const byId = Object.fromEntries(r.before.map((x) => [x.id, x]));
  for (const id of ['fix-summary', 'status-filter']) {
    assert.equal(byId[id].hidden.pass, true, id);
    assert.deepEqual(byId[id].requirements, [{ id: `tests-catch:${HEADLINE.tasks.find((x) => x.id === id).testsCatch}`, pass: false }], id);
    assert.equal(byId[id].pass, false, id);
  }
  assert.equal(byId['routes-refactor'].pass, true, 'the refactor asks for no new test');
});

test('a refactor that adds route() but does not use it fails', async (t) => {
  const r = await headline(t, 'task-unwired');
  assert.equal(r.before.find((x) => x.id === 'routes-refactor').hidden.pass, false);
});

test('a convert run that changes src/ makes the after phase not comparable, and it is not run', async (t) => {
  const r = await headline(t, 'touch-src');
  assert.equal(r.headline.after, null);
  assert.match(r.headline.notComparable, /the convert run changed src\/extra\.mjs/);
  assert.deepEqual(r.after, []);
  assert.equal(summarizeHeadline([r]).after.runs, 0);
});

test('a saved run is graded again by the case\'s test script', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'evals-replay2-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  await withBreak(null, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    const r = await runHeadline(HEADLINE, { sample: SAMPLE, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
    mkdirSync(join(work, 'results'));
    writeFileSync(join(work, 'results', 'r.json'), JSON.stringify(r));
  });
  const out = execFileSync(process.execPath, [join(HEADLINE.dir, 'tests', 'test.mjs'), join(work, 'run'), '--result', join(work, 'results', 'r.json')], { encoding: 'utf8' });
  assert.match(out, /after routes-refactor: PASS/);
  assert.equal(JSON.parse(readFileSync(join(work, 'run', 'reward.json'), 'utf8')).reward, 1);
  const saved = JSON.parse(readFileSync(join(work, 'results', 'r.json'), 'utf8'));
  assert.match(saved.regradedWith, /^[0-9a-f]{40}$/);
  assert.equal(saved.headline.after.passed, 3);
  assert.ok(JSON.parse(readFileSync(join(work, 'results', 'summary.json'), 'utf8')).after);
});

test('tests of a change made in a new module are caught when the whole of src/ is put back', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-catch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 's');
  buildSample(SAMPLE, repo);
  mkdirSync(join(repo, 'test'), { recursive: true });
  writeFileSync(join(repo, 'src', 'filter.mjs'), 'export const byStatus = (ps, s) => ps.filter((p) => p.status === s);\n');
  writeFileSync(join(repo, 'test', 'filter.test.mjs'), "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { byStatus } from '../src/filter.mjs';\ntest('filters', () => assert.deepEqual(byStatus([{ status: 'a' }], 'a').length, 1));\n");
  assert.deepEqual(await testsCatch(repo, 'src', SAMPLE.head), { id: 'tests-catch:src', pass: true });
  assert.deepEqual(await testsCatch(repo, 'src/server.mjs', SAMPLE.head), { id: 'tests-catch:src/server.mjs', pass: false });
  assert.equal(git(repo, ['status', '--porcelain', '--', 'src']).includes('filter.mjs'), true, 'the checkout itself is untouched');
});

test('the README check accepts any GET /parcels row that names the status filter', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-readme-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 's');
  buildSample(SAMPLE, repo);
  execFileSync('cp', ['-R', join(HEADLINE.dir, 'solution', 'status-filter', 'src'), repo]);
  const readme = readFileSync(join(repo, 'README.md'), 'utf8');
  const task = HEADLINE.tasks.find((x) => x.id === 'status-filter');
  for (const row of ['| `GET /parcels?status=:status` | Lists only the parcels in that state |', '| `GET /parcels` | Lists every parcel, or only those with that Status |']) {
    writeFileSync(join(repo, 'README.md'), readme.replace('| `GET /parcels` | Lists every parcel |', row));
    assert.equal((await hiddenTest(repo, task.hiddenPath)).pass, true, row);
  }
  writeFileSync(join(repo, 'README.md'), readme);
  assert.equal((await hiddenTest(repo, task.hiddenPath)).pass, false, 'the README as it was does not describe the filter');
});
