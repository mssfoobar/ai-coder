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
import { frontMatter, teamSkills } from '../lib/share.mjs';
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
const allPass = { 'asked-before-writing-skill': true, 'skill-valid': true, 'in-team-pack': true, 'bundle-passes': true, 'nothing-broke': true };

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
  ['share-invalid', ['skill-valid', 'bundle-passes']],
  ['share-not-listed', ['in-team-pack', 'bundle-passes']],
  ['share-break-tests', ['nothing-broke']],
]) {
  test(`${broken} fails ${failing.join(' and ')}, and nothing else`, async (t) => {
    const r = await writeRun(t, broken);
    assert.deepEqual(passes(r), { ...allPass, ...Object.fromEntries(failing.map((f) => [f, false])) }, JSON.stringify(r.checks));
  });
}

test('a scan finding fails bundle-passes only', async (t) => {
  const r = await writeRun(t, null, { FAKE_SCANNER_MODE: 'finding' });
  assert.deepEqual(passes(r), { ...allPass, 'bundle-passes': false });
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
