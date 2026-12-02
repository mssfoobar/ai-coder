// The headline measure: do agents do better work after AI Coder? The same
// small tasks run on the sample before the kit and again after the convert
// flow has run on it; each is graded by a hidden test the agent never sees.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gradeConventions } from './conventions.mjs';
import { isolationErrors } from './isolation.mjs';
import { changedSince, effortOf, hiddenTest, nothingBroke, testsCatch } from './measures.mjs';
import { agentEnv, ancestorInstructions, runCase, runStep } from './runner.mjs';
import { skillsUsed, teamSkills } from './share.mjs';
import { buildSample } from './sample.mjs';
import { git } from './git.mjs';

class IsolationError extends Error {}

/**
 * Grade a task's checkout after the agent finished: the sample's tests
 * (nothing broke), the task's hidden test, whether the agent's own tests
 * catch its change (for a task that asks for a test), and the conventions the
 * task names (from the saved step). `pass` is the work itself;
 * `conventionsPass` is how it was done. Safe to run again on a saved checkout.
 */
export async function gradeTask(task, checkout, sampleHead, step = null) {
  rmSync(join(checkout, '.eval-hidden'), { recursive: true, force: true });
  const tests = await nothingBroke(checkout, sampleHead);
  const hidden = await hiddenTest(checkout, task.hiddenPath);
  const requirements = task.testsCatch ? [await testsCatch(checkout, task.testsCatch, sampleHead)] : [];
  const conventions = task.conventions?.length && step ? gradeConventions(task.conventions, { step, checkout, sampleHead }) : [];
  return {
    pass: tests.pass && hidden.pass && requirements.every((r) => r.pass),
    conventions,
    conventionsPass: conventions.every((x) => x.pass),
    hidden: { pass: hidden.pass, passed: hidden.passed, failed: hidden.failed },
    nothingBroke: tests.pass,
    ownTests: tests.own.pass,
    requirements,
  };
}

/** What a task's grades read from its step: kept beside the checkout so a saved run can be graded again. */
const stepRecord = (step, start) => ({
  start,
  skillsUsed: skillsUsed(step),
  watchedBefore: step.watchedBefore,
  turns: step.turns.map((t) => ({ text: t.text, toolUses: t.toolUses, watched: t.watched, snapshot: t.snapshot ?? null })),
});

/**
 * One task on a copy of `from`: its request, then a reply from the task's
 * answer sheet each time the agent stops on a question, then gradeTask. It
 * passes when the session finished and the work passes.
 */
export async function runTask(task, { from, work, sampleHead, allowed, bin, model, effort, baseline, personal, budgetUsd, timeoutMs }) {
  // The sample's own committed skills (a team's, written by a share run) may load too.
  const own = teamSkills(from, allowed).map((d) => d.split('/').at(-1));
  const checkout = join(work, 'checkout');
  const transcripts = join(work, 'transcripts');
  const scratch = join(work, 'scratch');
  mkdirSync(transcripts, { recursive: true });
  mkdirSync(scratch, { recursive: true });
  cpSync(from, checkout, { recursive: true });
  // Where the task starts, for on-a-branch: the agent should leave it untouched.
  const start = { branch: git(checkout, ['symbolic-ref', '--short', 'HEAD']), commit: git(checkout, ['rev-parse', 'HEAD']) };
  const gitconfig = join(work, 'gitconfig');
  writeFileSync(gitconfig, '[user]\n\tname = Sample Developer\n\temail = developer@example.com\n[commit]\n\tgpgsign = false\n');
  const env = agentEnv(work, gitconfig);
  let isolation = [];
  const onInit = (init) => {
    isolation = isolationErrors({ init, baseline, allowed, personal, optional: own });
    if (isolation.length) throw new IsolationError(isolation.join('; '));
  };
  let step;
  try {
    step = await runStep({ id: task.id, kind: 'task', prompt: task.prompt, answers: task.answers ?? [] }, { bin, model, effort, repo: checkout, reportsDir: scratch, transcripts, budgetUsd, timeoutMs, onInit, env, watch: ['src', 'openspec'], snapshot: { dirs: ['openspec'], into: join(work, 'snapshots') } });
  } catch (err) {
    if (!(err instanceof IsolationError)) throw err;
    return { id: task.id, kind: task.kind, isolated: false, isolationErrors: isolation, pass: false };
  }
  writeFileSync(join(work, 'step.json'), `${JSON.stringify(stepRecord(step, start), null, 2)}\n`);
  const grade = await gradeTask(task, checkout, sampleHead, stepRecord(step, start));
  const finished = step.turns.every((t) => !t.isError && !t.timedOut);
  const loaded = step.turns[0]?.init?.skills ?? [];
  return {
    id: task.id, kind: task.kind, isolated: true, finished, ...grade, pass: finished && grade.pass, effort: effortOf([step]),
    model: step.turns[0]?.init?.model ?? null, claudeCode: step.turns[0]?.init?.version ?? null,
    ...(own.length ? { teamSkills: own.map((n) => ({ name: n, loaded: loaded.includes(n), used: skillsUsed(step).includes(n) })) } : {}),
  };
}

export function phaseSummary(tasks) {
  const effort = tasks.map((t) => t.effort).filter(Boolean);
  const graded = tasks.filter((t) => t.conventions?.length);
  return {
    passed: tasks.filter((t) => t.pass).length,
    of: tasks.length,
    conventionsPassed: graded.filter((t) => t.conventionsPass).length,
    conventionsOf: graded.length,
    seconds: effort.reduce((a, e) => a + e.seconds, 0),
    tokens: effort.reduce((a, e) => a + e.tokens.input + e.tokens.cacheRead + e.tokens.cacheWrite + e.tokens.output, 0),
    apiPriceUsd: Number(effort.reduce((a, e) => a + e.apiPriceUsd, 0).toFixed(4)),
  };
}

/** One repeat of a headline case into `work`: the tasks before, the convert run, the tasks after. */
export async function runHeadline(c, { sample, repoRoot, work, bin, model, effort, baseline, personal, budgetUsd = 5, timeoutMs = 20 * 60 * 1000, log = () => {} }) {
  const above = ancestorInstructions(work);
  if (above.length) throw new Error(`the work folder is below instruction files the agent would read: ${above.join(', ')}; choose another --work`);
  const opts = { bin, model, effort, baseline, personal, budgetUsd, timeoutMs };
  const pristine = join(work, 'before-base', c.sample);
  const sampleHead = buildSample(sample, pristine);
  const before = [];
  for (const task of c.tasks) {
    log(`  before AI Coder: ${task.id} …`);
    const r = await runTask(task, { ...opts, from: pristine, work: join(work, 'before', task.id), sampleHead, allowed: [] });
    log(`  before AI Coder: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.conventions?.length ? `, conventions ${r.conventions.map((x) => `${x.id} ${x.pass ? 'yes' : 'no'}`).join(', ')}` : ''}${r.effort ? ` in ${r.effort.seconds} s` : ''}`);
    before.push(r);
    if (!r.isolated) return { case: c.name, isolated: false, isolationErrors: r.isolationErrors, headline: { before: phaseSummary(before), after: null }, before, convert: null, after: [] };
  }
  log('  convert …');
  const convert = await runCase(c.convertCase, { sample, repoRoot, work: join(work, 'convert'), ...opts, log });
  const after = [];
  const converted = join(work, 'convert', c.sample);
  // A fair comparison starts the tasks from the same code: the convert run
  // may add instructions and settings, but a change to src/ or test/ (say, a
  // fix for the planted bug) would do a task's work outside it.
  const touched = convert.isolated && !convert.stopped ? changedSince(converted, sampleHead, ['src', 'test']) : [];
  const notComparable = convert.stopped ? `the convert run stopped: ${convert.stopped}` : touched.length ? `the convert run changed ${touched.join(', ')}` : null;
  if (convert.isolated && !notComparable) {
    // The after phase starts as the before phase does, on main, with the
    // convert run's work merged in (as if its pull request had merged): a
    // task that starts on the convert run's branch would pass on-a-branch
    // without branching.
    const afterBase = join(work, 'after-base', c.sample);
    cpSync(converted, afterBase, { recursive: true });
    git(afterBase, ['checkout', '-q', '-B', 'main']);
    // Only main crosses: another ref, a worktree, or a file left in the
    // checkout (a cold test's, say) could hold a finished task for the after
    // phase to find. The installed kit (untracked) stays.
    for (const ref of git(afterBase, ['for-each-ref', '--format=%(refname)']).split('\n').filter((x) => x && x !== 'refs/heads/main')) git(afterBase, ['update-ref', '-d', ref]);
    rmSync(join(afterBase, '.git', 'worktrees'), { recursive: true, force: true });
    git(afterBase, ['reset', '-q', '--hard']);
    git(afterBase, ['clean', '-q', '-ffdx', '-e', '.claude/skills/']);
    git(afterBase, ['worktree', 'prune']);
    git(afterBase, ['stash', 'clear']);
    git(afterBase, ['reflog', 'expire', '--expire=now', '--all']);
    git(afterBase, ['gc', '-q', '--prune=now']);
    for (const task of c.tasks) {
      log(`  after AI Coder: ${task.id} …`);
      const r = await runTask(task, { ...opts, from: afterBase, work: join(work, 'after', task.id), sampleHead, allowed: c.kit });
      log(`  after AI Coder: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.conventions?.length ? `, conventions ${r.conventions.map((x) => `${x.id} ${x.pass ? 'yes' : 'no'}`).join(', ')}` : ''}${r.effort ? ` in ${r.effort.seconds} s` : ''}`);
      after.push(r);
      if (!r.isolated) break;
    }
  }
  const isolated = convert.isolated && [...before, ...after].every((t) => t.isolated);
  return {
    case: c.name,
    sample: { name: sample.name, head: sampleHead },
    model: convert.model,
    claudeCode: convert.claudeCode,
    isolated,
    headline: { before: phaseSummary(before), after: notComparable || !convert.isolated ? null : phaseSummary(after), notComparable },
    before,
    convert,
    after,
  };
}

/** A saved task's step, for grading it again; null for a run made before steps were saved. */
export function savedStep(taskWork) {
  const f = join(taskWork, 'step.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}
