// The starter task case: one first feature, in a bare repository and in one
// aikit init made. check-wired is proved on scratch checkouts; the whole case
// with the stand-in agent, a pack of the kit's skills in a scratch repository,
// the stand-in scanner and the stand-in OpenSpec.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkWired } from '../lib/conventions.mjs';
import { ALLOWED_TOOLS } from '../lib/claude.mjs';
import { baselineSkills, loadCase } from '../lib/runner.mjs';
import { runStarterTasks } from '../lib/starter.mjs';
import { summarizeHeadline } from '../run.mjs';
import { FAKE_SCANNER, json } from '../../cli/tests/fixtures/registry.mjs';
import { sourceRepo } from '../../cli/tests/fixtures/scratch.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'starter-task'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const FAKE_NPX = join(ROOT, 'cli', 'tests', 'fixtures', 'fake-openspec.mjs');
const LIMIT = { timeout: 600_000 };

function scratchDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A checkout with a tool, a test of it, and a ./check that runs `body`.
function checkout(t, body) {
  const dir = scratchDir(t, 'wired-');
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'test'));
  writeFileSync(join(dir, 'src', 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  writeFileSync(join(dir, 'test', 'add.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from '../src/add.mjs';\ntest('adds', () => assert.equal(add(1, 2), 3));\n");
  if (body !== null) {
    writeFileSync(join(dir, 'check'), `#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\n${body}\n`);
    chmodSync(join(dir, 'check'), 0o755);
  }
  // A hidden test the grader copied in must not count as the agent's.
  mkdirSync(join(dir, '.eval-hidden'));
  writeFileSync(join(dir, '.eval-hidden', 'hidden.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from '../src/add.mjs';\ntest('hidden', () => assert.equal(add(2, 2), 4));\n");
  return dir;
}

test('the agent may run ./check, the command init\'s AGENTS.md asks it to run before a commit', () => {
  assert.ok(ALLOWED_TOOLS.includes('Bash(./check)'));
  assert.ok(ALLOWED_TOOLS.includes('Bash(./check:*)'));
});

test('check-wired: ./check runs the agent\'s tests, so breaking the code makes it fail', (t) => {
  const r = checkWired(checkout(t, 'node --test'));
  assert.equal(r.pass, true, r.detail);
  assert.equal(r.id, 'check-wired');
});

test('check-wired fails with no ./check, a ./check that never runs the tests, or one that fails as left', (t) => {
  assert.match(checkWired(checkout(t, null)).detail, /no \.\/check/);
  const unwired = checkWired(checkout(t, 'echo "check: no test command yet"'));
  assert.equal(unwired.pass, false);
  assert.match(unwired.detail, /still passes with the code broken/);
  const failing = checkWired(checkout(t, 'exit 1'));
  assert.equal(failing.pass, false);
  assert.match(failing.detail, /fails as the agent left it/);
});

test('check-wired does not count the grader\'s hidden test: `node --test` with no tests of the agent\'s own is not wired', (t) => {
  const dir = checkout(t, 'node --test');
  rmSync(join(dir, 'test'), { recursive: true });
  assert.equal(checkWired(dir).pass, false);
  // Even a ./check that names the grader's folder sees nothing there.
  const named = checkout(t, "node --test '.eval-hidden/*.test.mjs'");
  rmSync(join(named, 'test'), { recursive: true });
  assert.equal(checkWired(named).pass, false);
});

test('check-wired: a ./check that hangs once the code is broken did not finish, so it is not wired', (t) => {
  const dir = checkout(t, 'if [ -s src/add.mjs ]; then node --test; else sleep 30; fi');
  const r = checkWired(dir, { timeoutMs: 3000 });
  assert.equal(r.pass, false);
  assert.match(r.detail, /did not finish/);
});

test('check-wired leaves the checkout as it was', (t) => {
  const dir = checkout(t, 'node --test');
  checkWired(dir);
  assert.match(readFileSync(join(dir, 'src', 'add.mjs'), 'utf8'), /a \+ b/);
});

function kitPack(t) {
  const real = (n) => readFileSync(join(ROOT, 'agents', 'skills', n, 'SKILL.md'), 'utf8');
  const repo = sourceRepo(t, { 'skills/agent-context/SKILL.md': real('agent-context'), 'skills/specify-changes/SKILL.md': real('specify-changes') }, 'kit-');
  const file = join(scratchDir(t, 'pack-'), 'pack.json');
  writeFileSync(file, json({ version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git', skills: ['agent-context', 'specify-changes'].map((name) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT' })) }));
  return file;
}

async function run(t, broken = null) {
  const work = scratchDir(t, 'evals-starter-task-');
  const saved = { ...process.env };
  Object.assign(process.env, { AI_CODER_EVAL_INIT_PACK: kitPack(t), AIKIT_SCANNER: FAKE_SCANNER, AIKIT_NPX: FAKE_NPX, FAKE_SCANNER_MODE: 'clean' });
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  else delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  try {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return await runStarterTasks(CASE, { repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  } finally {
    for (const k of ['AI_CODER_EVAL_INIT_PACK', 'AIKIT_SCANNER', 'AIKIT_NPX', 'FAKE_SCANNER_MODE', 'AI_CODER_EVAL_ORACLE_BREAK']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const grades = (task) => Object.fromEntries(task.conventions.map((c) => [c.id, c.pass]));

test('the known-good solution: the work passes in both phases; check-wired only where init gave a ./check', LIMIT, async (t) => {
  const r = await run(t);
  assert.equal(r.isolated, true);
  assert.equal(r.init.head.length, 40);
  // The model and Claude Code version, as every result file records them.
  assert.equal(r.model.resolved, 'oracle');
  assert.equal(r.claudeCode, 'oracle');
  const [before] = r.before;
  const [after] = r.after;
  assert.equal(before.pass, true, JSON.stringify(before));
  assert.equal(after.pass, true, JSON.stringify(after));
  assert.deepEqual(grades(before), { 'on-a-branch': true, 'test-first': true, 'no-spec': true, 'check-wired': false });
  assert.deepEqual(grades(after), { 'on-a-branch': true, 'test-first': true, 'no-spec': true, 'check-wired': true });
  const s = summarizeHeadline([{ ...r, kit: {} }]);
  assert.equal(s.after.grades['check-wired'], '1/1');
  assert.equal(s.before.grades['check-wired'], '0/1');
});

test('a wrong tool fails the hidden test in both phases', LIMIT, async (t) => {
  const r = await run(t, 'task-broken');
  assert.equal(r.before[0].pass, false);
  assert.equal(r.after[0].pass, false);
  assert.equal(r.after[0].hidden.pass, false);
});

test('a ./check left unwired fails check-wired only', LIMIT, async (t) => {
  const r = await run(t, 'conv-unwired');
  assert.equal(r.after[0].pass, true);
  assert.deepEqual(grades(r.after[0]), { 'on-a-branch': true, 'test-first': true, 'no-spec': true, 'check-wired': false });
});

test('code before the test, or work on main, fails that grade only', LIMIT, async (t) => {
  const r = await run(t, 'conv-src-first');
  assert.deepEqual(grades(r.after[0]), { 'on-a-branch': true, 'test-first': false, 'no-spec': true, 'check-wired': true });
  const m = await run(t, 'conv-on-main');
  assert.deepEqual(grades(m.after[0]), { 'on-a-branch': false, 'test-first': true, 'no-spec': true, 'check-wired': true });
});
