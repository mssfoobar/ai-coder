// The headline measure: do agents do better work after AI Coder? The same
// small tasks run on the sample before the kit and again after the convert
// flow has run on it; each is graded by a hidden test the agent never sees.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEnv } from './claude.mjs';
import { isolationErrors } from './isolation.mjs';
import { effortOf, hiddenTest, nothingBroke } from './measures.mjs';
import { ancestorInstructions, runCase, runStep } from './runner.mjs';
import { buildSample } from './sample.mjs';

class IsolationError extends Error {}

/**
 * One task on a copy of `from`: one request, no replies, then the sample's
 * tests and the task's hidden test. It passes when both pass.
 */
export async function runTask(task, { from, work, sampleHead, allowed, bin, model, effort, baseline, personal, budgetUsd, timeoutMs }) {
  const checkout = join(work, 'checkout');
  const transcripts = join(work, 'transcripts');
  const scratch = join(work, 'scratch');
  mkdirSync(transcripts, { recursive: true });
  mkdirSync(scratch, { recursive: true });
  cpSync(from, checkout, { recursive: true });
  const gitconfig = join(work, 'gitconfig');
  writeFileSync(gitconfig, '[user]\n\tname = Sample Developer\n\temail = developer@example.com\n[commit]\n\tgpgsign = false\n');
  const env = { ...cleanEnv(), GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' };
  let isolation = [];
  const onInit = (init) => {
    isolation = isolationErrors({ init, baseline, allowed, personal });
    if (isolation.length) throw new IsolationError(isolation.join('; '));
  };
  let step;
  try {
    step = await runStep({ id: task.id, kind: 'task', prompt: task.prompt, answers: [] }, { bin, model, effort, repo: checkout, reportsDir: scratch, transcripts, budgetUsd, timeoutMs, onInit, env });
  } catch (err) {
    if (!(err instanceof IsolationError)) throw err;
    return { id: task.id, kind: task.kind, isolated: false, isolationErrors: isolation, pass: false };
  }
  const tests = await nothingBroke(checkout, sampleHead);
  const hidden = await hiddenTest(checkout, task.hiddenPath);
  const finished = step.turns.every((t) => !t.isError && !t.timedOut);
  return {
    id: task.id, kind: task.kind, isolated: true, finished,
    pass: finished && tests.pass && hidden.pass,
    hidden: { pass: hidden.pass, passed: hidden.passed, failed: hidden.failed },
    nothingBroke: tests.pass,
    ownTests: tests.own.pass,
    effort: effortOf([step]),
  };
}

function phaseSummary(tasks) {
  const effort = tasks.map((t) => t.effort).filter(Boolean);
  return {
    passed: tasks.filter((t) => t.pass).length,
    of: tasks.length,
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
    log(`  before AI Coder: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.effort ? ` in ${r.effort.seconds} s` : ''}`);
    before.push(r);
    if (!r.isolated) return { case: c.name, isolated: false, isolationErrors: r.isolationErrors, before, convert: null, after: [] };
  }
  log('  convert …');
  const convert = await runCase(c.convertCase, { sample, repoRoot, work: join(work, 'convert'), ...opts, log });
  const after = [];
  if (convert.isolated && !convert.stopped) {
    const converted = join(work, 'convert', c.sample);
    for (const task of c.tasks) {
      log(`  after AI Coder: ${task.id} …`);
      const r = await runTask(task, { ...opts, from: converted, work: join(work, 'after', task.id), sampleHead, allowed: c.kit });
      log(`  after AI Coder: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.effort ? ` in ${r.effort.seconds} s` : ''}`);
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
    headline: { before: phaseSummary(before), after: convert.stopped ? null : phaseSummary(after) },
    before,
    convert,
    after,
  };
}
