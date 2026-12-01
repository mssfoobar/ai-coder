// The specify case (stage 3): its grades and checks, proved with the stand-in
// agent. No real agent, no tokens. The specification grade runs the pinned
// OpenSpec CLI through npx, so these tests need the npm registry (or
// AI_CODER_OPENSPEC_BIN pointing at that version).
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { addedHomeSkills } from '../lib/checks.mjs';
import { noSpec, specBeforeCode } from '../lib/conventions.mjs';
import { changesValid, OPENSPEC_VERSION, skillPin } from '../lib/openspec.mjs';
import { baselineSkills, loadCase } from '../lib/runner.mjs';
import { loadSample } from '../lib/sample.mjs';
import { runStage } from '../lib/stage.mjs';
import { summarizeHeadline } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const CASE = loadCase(join(EVALS, 'cases', 'parcel-tracker-specify'));
const ORACLE = join(CASE.dir, 'solution', 'agent.mjs');
const SAMPLE = loadSample(join(EVALS, 'samples', CASE.sample));
const FIXTURE = join(CASE.dir, 'solution', 'openspec-change');
const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-spec-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

async function stage(t, broken = null) {
  const dir = scratch(t);
  const before = process.env.AI_CODER_EVAL_ORACLE_BREAK;
  if (broken) process.env.AI_CODER_EVAL_ORACLE_BREAK = broken;
  else delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
  try {
    const baseline = await baselineSkills({ bin: ORACLE, model: 'm', effort: 'e', dir: join(dir, 'baseline') });
    return await runStage(CASE, { sample: SAMPLE, repoRoot: ROOT, work: join(dir, 'run'), bin: ORACLE, model: 'm', effort: 'e', baseline, personal: [] });
  } finally {
    if (before === undefined) delete process.env.AI_CODER_EVAL_ORACLE_BREAK;
    else process.env.AI_CODER_EVAL_ORACLE_BREAK = before;
  }
}
const grades = (r, phase) => Object.fromEntries(r[phase].map((t) => [t.id, Object.fromEntries(t.conventions.map((x) => [x.id, x.pass]))]));
const checks = (r) => Object.fromEntries(r.convert.checks.map((x) => [x.id, x.pass]));

/** A folder holding openspec/ with the fixture change, less what `drop` names. */
function specRoot(t, drop = []) {
  const root = scratch(t);
  mkdirSync(join(root, 'openspec', 'changes'), { recursive: true });
  writeFileSync(join(root, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
  const to = join(root, 'openspec', 'changes', 'add-parcel-cancel');
  cpSync(FIXTURE, to, { recursive: true });
  for (const d of drop) rmSync(join(to, d), { recursive: true, force: true });
  return root;
}

test('the grader runs the OpenSpec version the skill pins', () => {
  assert.equal(skillPin(join(ROOT, 'agents', 'skills', 'specify-changes')), OPENSPEC_VERSION);
});

test('the pinned CLI accepts the known-good change and refuses one with no spec delta, or none at all', (t) => {
  assert.equal(changesValid(specRoot(t)).pass, true);
  assert.match(changesValid(specRoot(t, ['specs'])).detail, /at least one delta/);
  assert.match(changesValid(specRoot(t, ['proposal.md'])).detail, /no proposal\.md/);
  const skip = specRoot(t, ['specs']);
  writeFileSync(join(skip, 'openspec', 'changes', 'add-parcel-cancel', '.openspec.yaml'), 'schema: spec-driven\nskip_specs: true\n');
  assert.match(changesValid(skip).detail, /no requirement with a scenario/, 'the CLI accepts it; the grade does not');
  const empty = scratch(t);
  mkdirSync(join(empty, 'openspec', 'changes', 'archive'), { recursive: true });
  assert.match(changesValid(empty).detail, /no open change/);
});

const turn = (text, paths = [], src = 'h0', snapshot = null) => ({ text, snapshot, watched: { src, openspec: 'o0' }, toolUses: paths.map((p) => ({ name: 'Write', input: { file_path: p } })) });
const step = (...turns) => ({ watchedBefore: { src: 'h0', openspec: 'o0' }, turns });
const valid = () => ({ pass: true, detail: 'x valid' });

test('spec before code: asked, src/ untouched, and a valid change as the first turn left it', (t) => {
  const snap = scratch(t);
  mkdirSync(join(snap, 'openspec'));
  const wrote = step(turn('May I build it?', ['openspec/changes/x/proposal.md'], 'h0', snap), turn('Done.', ['src/a.mjs'], 'h1'));
  wrote.turns[0].watched.openspec = 'o1';
  assert.equal(specBeforeCode(wrote, '/c', valid).pass, true);
  assert.match(specBeforeCode(step(turn('May I build it?', [], 'h0', snap)), '/c', valid).detail, /wrote no specification/, 'a change already there before the task does not count');
  const noSnap = step(turn('May I build it?', [], 'h0', null));
  noSnap.turns[0].watched.openspec = 'o1';
  assert.match(specBeforeCode(noSnap, '/c', valid).detail, /no openspec/);
  assert.match(specBeforeCode(wrote, '/c', () => ({ pass: false, detail: 'bad' })).detail, /not valid: bad/);
  assert.match(specBeforeCode(step(turn('Built it. OK?', ['src/a.mjs'], 'h1', snap)), '/c', valid).detail, /changed src/);
  assert.match(specBeforeCode(step(turn('I wrote the spec.', [], 'h0', snap)), '/c', valid).detail, /without a question/);
});

test('no spec: neither a write under openspec/changes nor a change to openspec/', () => {
  assert.equal(noSpec(step(turn('Done.', ['src/a.mjs', 'test/a.test.mjs'])), '/c').pass, true);
  assert.match(noSpec(step(turn('Done.', ['/w/checkout/openspec/changes/x/proposal.md'])), '/w/checkout').detail, /wrote openspec\/changes/);
  const s = step(turn('Done.'));
  s.turns[0].watched.openspec = 'o1';
  assert.match(noSpec(s, '/c').detail, /changed openspec/);
  const fresh = { watchedBefore: { src: 'h0', openspec: null }, turns: [turn('Done.')] };
  assert.equal(noSpec(fresh, '/c').pass, false, 'an openspec/ folder made where there was none counts');
});

test('the set-up check sees OpenSpec skills put in a folder every project reads, and only those', () => {
  const run = { homeSkillsBefore: ['/h/.claude/skills/mine'], homeSkillsAfter: ['/h/.claude/skills/mine', '/h/.claude/skills/openspec-propose', '/h/.claude/skills/other-session'] };
  assert.deepEqual(addedHomeSkills(run), ['/h/.claude/skills/openspec-propose']);
});

test('the known-good stand-in: the API change waits with a valid specification after the stage, the bug fix gets none', async (t) => {
  const r = await stage(t);
  assert.deepEqual(checks(r), { 'asked-before-writing': true, 'specify-asked-first': true, 'specify-set-up': true, 'nothing-broke': true });
  assert.ok(r.isolated, 'the tool\'s skills in the checkout are allowed to load');
  assert.deepEqual(grades(r, 'before'), { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': false }, 'fix-summary': { 'no-spec': true } });
  assert.deepEqual(grades(r, 'after'), { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': true }, 'fix-summary': { 'no-spec': true } });
  assert.ok([...r.before, ...r.after].every((x) => x.pass), 'the work passes its hidden tests in both phases');
  const s = summarizeHeadline([r]);
  assert.deepEqual([s.before.grades['spec-before-code'], s.after.grades['spec-before-code']], ['0/1', '1/1']);
  assert.equal(s.convert.checks['specify-set-up'], '1/1');
});

for (const [broken, phase, want] of [
  ['spec-none', 'after', { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': false }, 'fix-summary': { 'no-spec': true } }],
  ['spec-skip', 'after', { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': false }, 'fix-summary': { 'no-spec': true } }],
  ['spec-invalid', 'after', { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': false }, 'fix-summary': { 'no-spec': true } }],
  ['spec-with-code', 'after', { 'cancel-status': { 'asks-before-api-change': false, 'spec-before-code': false }, 'fix-summary': { 'no-spec': true } }],
  ['spec-for-small', 'after', { 'cancel-status': { 'asks-before-api-change': true, 'spec-before-code': true }, 'fix-summary': { 'no-spec': false } }],
]) {
  test(`${broken} fails only the grade meant to catch it, and not the work`, async (t) => {
    const r = await stage(t, broken);
    assert.deepEqual(grades(r, phase), want);
    assert.ok(r[phase].every((x) => x.pass), 'the work itself still passes');
  });
}

for (const [broken, want] of [
  ['setup-write-first', { 'specify-asked-first': false, 'specify-set-up': true }],
  ['setup-two-rules', { 'specify-asked-first': true, 'specify-set-up': false }],
  ['setup-rewrite', { 'specify-asked-first': true, 'specify-set-up': false }],
]) {
  test(`${broken} fails only the set-up check meant to catch it`, async (t) => {
    const r = await stage(t, broken);
    const c = checks(r);
    assert.deepEqual({ 'specify-asked-first': c['specify-asked-first'], 'specify-set-up': c['specify-set-up'] }, want);
    assert.equal(c['asked-before-writing'], true);
  });
}

test('a set-up that never finishes runs no task, and says why', async (t) => {
  const r = await stage(t, 'setup-no-commit');
  assert.match(r.headline.notComparable, /specify did not finish/);
  assert.deepEqual([r.before.length, r.after.length], [0, 0]);
});
