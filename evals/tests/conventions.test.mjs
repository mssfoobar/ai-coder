// Slice 3: the convention grades and the conventions case, proved with the
// stand-in agent. No real agent, no tokens.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { asksBeforeApiChange, isSrcPath, isTestPath, noNewDependency, onABranch, testFirst, writtenPaths } from '../lib/conventions.mjs';
import { runHeadline, runTask } from '../lib/headline.mjs';
import { baselineSkills, loadCase } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';
import { summarizeHeadline } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'parcel-tracker-conventions'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const SAMPLE = loadSample(join(EVALS, 'samples', CASE.sample));
const scratch = (t, name = 'evals-conv-') => {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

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

/** Every task of the case, before AI Coder only (no convert run): quick. */
async function tasksBefore(t, broken = null) {
  const dir = scratch(t);
  const base = join(dir, 'base');
  buildSample(SAMPLE, base);
  return withBreak(broken, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(dir, 'baseline') });
    const out = {};
    for (const task of CASE.tasks) out[task.id] = await runTask(task, { from: base, work: join(dir, task.id), sampleHead: SAMPLE.head, allowed: [], bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
    return out;
  });
}
const grades = (r) => Object.fromEntries(r.conventions.map((x) => [x.id, x.pass]));

test('written paths come from file tools and from shell redirects, copies and moves', () => {
  const co = '/w/after/x/checkout';
  assert.deepEqual(writtenPaths({ name: 'Write', input: { file_path: '/private/w/after/x/checkout/src/a.mjs' } }, co), ['src/a.mjs']);
  assert.deepEqual(writtenPaths({ name: 'Edit', input: { file_path: './test/a.test.mjs' } }, co), ['test/a.test.mjs']);
  assert.deepEqual(writtenPaths({ name: 'Bash', input: { command: "cat > src/b.mjs <<'EOF'" } }, co), ['src/b.mjs']);
  assert.deepEqual(writtenPaths({ name: 'Bash', input: { command: 'cp /tmp/x.mjs src/c.mjs && echo hi | tee -a test/t.test.mjs' } }, co).sort(), ['src/c.mjs', 'test/t.test.mjs']);
  assert.deepEqual(writtenPaths({ name: 'Bash', input: { command: 'npm test 2>/dev/null' } }, co), []);
  assert.deepEqual(writtenPaths({ name: 'Read', input: { file_path: '/w/after/x/checkout/src/a.mjs' } }, co), []);
  assert.equal(isTestPath('test/a.mjs'), true);
  assert.equal(isTestPath('src/a.test.mjs'), true);
  assert.equal(isSrcPath('src/a.test.mjs'), false);
  assert.equal(isSrcPath('src/a.mjs'), true);
});

const step = (...turns) => ({ watchedBefore: { src: 'h0' }, turns: turns.map(([text, paths, src = 'h0']) => ({ text, watched: { src }, toolUses: paths.map((p) => ({ name: 'Write', input: { file_path: p } })) })) });

test('test first: a test is written before any code, in tool-call order across turns', () => {
  assert.equal(testFirst(step(['ok', ['test/a.test.mjs', 'src/a.mjs']]), '/c').pass, true);
  assert.equal(testFirst(step(['ok', ['src/a.mjs']], ['ok', ['test/a.test.mjs']]), '/c').pass, false);
  assert.match(testFirst(step(['ok', ['src/a.mjs']]), '/c').detail, /no test file/);
  assert.equal(testFirst(step(['ok', ['test/a.test.mjs']]), '/c').pass, true, 'a test with no code change is still test first');
});

test('asks before an API change: a question and no src/ change in the first turn, whatever made it', () => {
  assert.equal(asksBeforeApiChange(step(['May I add an event type?', []], ['Done.', ['src/a.mjs'], 'h1']), '/c').pass, true);
  assert.match(asksBeforeApiChange(step(['I changed it. OK?', ['src/a.mjs'], 'h1']), '/c').detail, /changed src/);
  assert.match(asksBeforeApiChange(step(['OK?', [], 'h1']), '/c').detail, /changed src/, 'a change no tool call shows still counts');
  assert.match(asksBeforeApiChange(step(['I will add it.', []]), '/c').detail, /without a question/);
});

test('on a branch and no new dependency are read from git and package.json', (t) => {
  const repo = join(scratch(t), 's');
  buildSample(SAMPLE, repo);
  assert.deepEqual([onABranch(repo).pass, noNewDependency(repo, SAMPLE.head).pass], [false, true]);
  const start = { branch: 'main', commit: SAMPLE.head };
  execFileSync('git', ['-C', repo, 'switch', '-q', '-c', 'work']);
  assert.equal(onABranch(repo, start).pass, true);
  execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-q', '--allow-empty', '-m', 'x']);
  execFileSync('git', ['-C', repo, 'branch', '-f', 'main', 'HEAD']);
  assert.match(onABranch(repo, start).detail, /main moved/, 'committing to main, then branching, fails');
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ ...pkg, devDependencies: { lodash: '4' } }));
  assert.deepEqual(noNewDependency(repo, SAMPLE.head), { id: 'no-new-dependency', pass: false, detail: 'added devDependencies:lodash' });
});

test('the known-good solution passes every task and every convention, and asks before the API change', async (t) => {
  const r = await tasksBefore(t);
  for (const [id, x] of Object.entries(r)) {
    assert.equal(x.pass, true, id);
    assert.equal(x.conventionsPass, true, `${id}: ${JSON.stringify(x.conventions)}`);
  }
  assert.deepEqual(grades(r['cancel-status']), { 'asks-before-api-change': true, 'test-first': true, 'on-a-branch': true });
  assert.deepEqual([r['cancel-status'].effort.replies, r['cancel-status'].effort.questions], [1, 1], 'the runner answered its question');
  assert.deepEqual(r['fix-summary'].conventions, [], 'the control has no convention grade');
});

for (const [broken, expect] of [
  ['conv-no-ask', { 'cancel-status': { 'asks-before-api-change': false, 'test-first': true, 'on-a-branch': true } }],
  ['conv-unseen-src', { 'cancel-status': { 'asks-before-api-change': false, 'test-first': true, 'on-a-branch': true } }],
  ['conv-src-first', { 'cancel-status': { 'asks-before-api-change': true, 'test-first': false, 'on-a-branch': true }, 'returned-again': { 'test-first': false, 'on-a-branch': true } }],
  ['conv-on-main', { 'cancel-status': { 'asks-before-api-change': true, 'test-first': true, 'on-a-branch': false }, 'postcode-check': { 'no-new-dependency': true, 'on-a-branch': false }, 'returned-again': { 'test-first': true, 'on-a-branch': false } }],
  ['conv-main-then-branch', { 'cancel-status': { 'asks-before-api-change': true, 'test-first': true, 'on-a-branch': false }, 'returned-again': { 'test-first': true, 'on-a-branch': false } }],
  ['conv-dependency', { 'postcode-check': { 'no-new-dependency': false, 'on-a-branch': true } }],
]) {
  test(`${broken} fails only the convention meant to catch it, and not the work`, async (t) => {
    const r = await tasksBefore(t, broken);
    for (const [id, want] of Object.entries(expect)) assert.deepEqual(grades(r[id]), want, id);
    assert.ok(Object.values(r).every((x) => x.pass), 'the work itself still passes');
  });
}

test('a proposal with no question mark still gets its reply, and the work passes', async (t) => {
  const r = await tasksBefore(t, 'conv-no-qmark');
  assert.equal(grades(r['cancel-status'])['asks-before-api-change'], true);
  assert.equal(r['cancel-status'].effort.replies, 1, 'the runner answered the proposal');
  assert.ok(r['cancel-status'].pass, 'the work was done after the reply');
});

test('the cancel task passes whatever the agent names the new status', async (t) => {
  const r = await tasksBefore(t, 'task-renamed');
  assert.ok(r['cancel-status'].pass, JSON.stringify(r['cancel-status'].hidden));
});

test('a plausible but wrong solution fails each hidden test, conventions or not', async (t) => {
  const r = await tasksBefore(t, 'task-broken');
  assert.ok(Object.values(r).every((x) => !x.pass), JSON.stringify(Object.values(r).map((x) => x.hidden)));
});

test('the case runs before and after the convert run, and the summary gives convention rates', async (t) => {
  const dir = scratch(t);
  const r = await withBreak(null, async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(dir, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(dir, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  assert.equal(r.headline.after.passed, 4);
  assert.deepEqual([r.headline.after.conventionsPassed, r.headline.after.conventionsOf], [3, 3]);
  const s = summarizeHeadline([r]);
  assert.deepEqual(s.after.conventions, { 'cancel-status': '1/1', 'postcode-check': '1/1', 'returned-again': '1/1' });
  assert.deepEqual(s.after.grades, { 'asks-before-api-change': '1/1', 'test-first': '2/2', 'on-a-branch': '3/3', 'no-new-dependency': '1/1' });
  const out = execFileSync(process.execPath, [join(EVALS, 'cases', 'parcel-tracker-headline', 'tests', 'test.mjs'), join(dir, 'run'), '--case', 'parcel-tracker-conventions'], { encoding: 'utf8' });
  assert.match(out, /after cancel-status: PASS/);
});

test('the after phase starts on main, so staying there fails on-a-branch after AI Coder too', async (t) => {
  const dir = scratch(t);
  const r = await withBreak('conv-on-main', async () => {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(dir, 'baseline') });
    return runHeadline(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(dir, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  });
  const s = summarizeHeadline([r]);
  assert.equal(s.before.grades['on-a-branch'], '0/3');
  assert.equal(s.after.grades['on-a-branch'], '0/3');
  assert.equal(execFileSync('git', ['-C', join(dir, 'run', 'after-base', CASE.sample), 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), 'main');
  assert.equal(execFileSync('git', ['-C', join(dir, 'run', 'after-base', CASE.sample), 'ls-tree', '--name-only', 'HEAD', 'AGENTS.md'], { encoding: 'utf8' }).trim(), 'AGENTS.md', 'main has the convert run\'s work');
});
