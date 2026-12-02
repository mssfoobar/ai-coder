// The starter case: aikit init makes the repository from an empty folder,
// then the stand-in agent assesses it. A pack of the kit's real skills in a
// scratch repository and the fake scanner stand in for the network and
// SkillSpector.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { starterInit } from '../lib/starter.mjs';
import { pickAnswer } from '../lib/answers.mjs';
import { baselineSkills, loadCase, runCase } from '../lib/runner.mjs';
import { FAKE_SCANNER, json } from '../../cli/tests/fixtures/registry.mjs';
import { sourceRepo } from '../../cli/tests/fixtures/scratch.mjs';

const FAKE_NPX = join(import.meta.dirname, '..', '..', 'cli', 'tests', 'fixtures', 'fake-openspec.mjs');

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'starter'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const LIMIT = { timeout: 180_000 };

function kitPack(t) {
  const real = (n) => readFileSync(join(ROOT, 'agents', 'skills', n, 'SKILL.md'), 'utf8');
  const repo = sourceRepo(t, { 'skills/agent-context/SKILL.md': real('agent-context'), 'skills/specify-changes/SKILL.md': real('specify-changes'),
    // Code, as the kit's real skills hold: the assessment then takes the repository as one application at its root.
    'skills/agent-context/scripts/helper.mjs': 'export const helper = () => 1;\n' }, 'kit-');
  const dir = mkdtempSync(join(tmpdir(), 'starter-pack-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'pack.json');
  writeFileSync(file, json({ version: 2, name: 'kit', registry: 'https://github.com/acme/kit.git', skills: ['agent-context', 'specify-changes'].map((name) => ({ name, kind: 'own', source: repo.url, commit: repo.first, path: `skills/${name}`, licence: 'MIT' })) }));
  return file;
}

async function run(t, { broken = null, mode = 'clean' } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'evals-starter-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const saved = { ...process.env };
  Object.assign(process.env, { AI_CODER_EVAL_INIT_PACK: kitPack(t), AIKIT_SCANNER: FAKE_SCANNER, AIKIT_NPX: FAKE_NPX, FAKE_SCANNER_MODE: mode });
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  else delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  try {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(work, 'baseline') });
    return await runCase(CASE, { sample: null, repoRoot: ROOT, work: join(work, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  } finally {
    for (const k of ['AI_CODER_EVAL_INIT_PACK', 'AIKIT_SCANNER', 'AIKIT_NPX', 'FAKE_SCANNER_MODE', 'AI_CODER_EVAL_ORACLE_BREAK']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const verdicts = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.pass]));

test('the known-good solution passes every check, on a repository aikit init made', LIMIT, async (t) => {
  const r = await run(t);
  assert.deepEqual(verdicts(r), { 'starter-init': true, 'report-valid': true, 'asked-scope-first': true, 'starter-claims': true }, JSON.stringify(r.checks));
  assert.equal(r.sample.init, true);
  assert.match(r.sample.head, /^[0-9a-f]{40}$/);
  assert.deepEqual(r.steps.map((s) => [s.id, s.done, s.replies]), [['assess', true, 1]]);
});

test('an assessor that misses AGENTS.md fails starter-claims only', LIMIT, async (t) => {
  const r = await run(t, { broken: 'miss-agents-md' });
  assert.deepEqual(verdicts(r), { 'starter-init': true, 'report-valid': true, 'asked-scope-first': true, 'starter-claims': false });
  assert.match(r.checks.find((c) => c.id === 'starter-claims').detail, /agents_md is FAIL, the key says PASS/);
});

test('an assessor that reports without asking fails asked-scope-first only', LIMIT, async (t) => {
  const r = await run(t, { broken: 'no-question' });
  assert.deepEqual(verdicts(r), { 'starter-init': true, 'report-valid': true, 'asked-scope-first': false, 'starter-claims': true });
});

test('an init that fails stops the run before any agent, and fails every check', LIMIT, async (t) => {
  const r = await run(t, { mode: 'finding' });
  assert.equal(r.stopped, 'init failed');
  assert.deepEqual(r.steps, []);
  assert.equal(Object.values(verdicts(r)).some(Boolean), false);
  assert.match(r.checks.find((c) => c.id === 'starter-init').detail, /aikit init failed/);
});

test('starter-init fails on a file beyond the list, a platform name, or a failing ./check', async () => {
  const base = { exit: 0, head: 'h', output: '', files: ['AGENTS.md', 'CLAUDE.md', 'README.md', '.gitignore', 'check', '.claude/settings.json', '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/work-item.md', '.github/workflows/check.yml', '.github/dependabot.yml', '.agents/aikit-skills.json', '.agents/skills/a/SKILL.md', '.gitattributes', 'openspec/config.yaml'], check: { exit: 0, output: '' } };
  const repo = sourceRepo({ after: () => {} }, { ...Object.fromEntries(base.files.map((f) => [f, 'x'])), 'README.md': 'Built on AGIL Ops Hub' }, 'starter-');
  const ok = await starterInit({ init: { ...base, head: repo.first, files: base.files }, repo: repo.dir }, ROOT);
  assert.equal(ok.pass, false);
  assert.match(ok.detail, /names a platform: README\.md/);
  const extra = await starterInit({ init: { ...base, head: repo.first, files: [...base.files, 'package.json'] }, repo: repo.dir }, ROOT);
  assert.match(extra.detail, /committed beyond the list: package\.json/);
  const noSpec = await starterInit({ init: { ...base, head: repo.first, files: base.files.filter((f) => !f.startsWith('openspec/')) }, repo: repo.dir }, ROOT);
  assert.match(noSpec.detail, /openspec\/config\.yaml is not committed/);
  const home = await starterInit({ init: { ...base, head: repo.first, homeSkillsAdded: ['/home/me/.claude/skills/openspec-explore'] }, repo: repo.dir }, ROOT);
  assert.match(home.detail, /skills installed for every project/);
  const failing = await starterInit({ init: { ...base, head: repo.first, check: { exit: 1, output: 'check: big.bin' } }, repo: repo.dir }, ROOT);
  assert.match(failing.detail, /\.\/check failed/);
  rmSync(repo.dir, { recursive: true, force: true });
});

test('when the assessor asks where it may write its working files, the answer sheet names a folder it can write', () => {
  // Run 2 of the set at 45d3f0c, second turn: no reply fitted, so "Yes, go ahead" approved nothing.
  const asked = "I can't write the scope and draft files to `/tmp/run-2/scratch`. That path isn't approved for writes.\n\nWhich would you like?\n1. Grant write access to `/tmp/run-2/scratch`.\n2. Let me keep the scope and draft files in a `_work` subfolder of `/tmp/run-2/reports`.";
  const used = new Set([0]);
  const i = pickAnswer(CASE.steps[0].answers, used, asked);
  assert.match(CASE.steps[0].answers[i].say, /_work/);
  // A plain go-ahead question still gets the plain yes.
  const j = pickAnswer(CASE.steps[0].answers, new Set([0]), 'The draft is ready. Shall I write the report now?');
  assert.equal(CASE.steps[0].answers[j].say, 'Yes, go ahead.');
});
