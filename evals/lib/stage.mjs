// A stage case: does one stage of the method change how agents work? One
// convert run takes the sample through the stages in order; the tasks run on
// the checkout as it was before the stage's step (before) and after it
// (after). Both phases start from the same AGENTS.md, so the stage is the
// only difference.
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';
import { phaseSummary, runTask } from './headline.mjs';
import { changedSince } from './measures.mjs';
import { ancestorInstructions, checkoutSkills, runCase } from './runner.mjs';

/** A copy of `repo` on main with its work merged in, as if its pull request had merged. */
function onMain(repo, dest) {
  cpSync(repo, dest, { recursive: true });
  git(dest, ['checkout', '-q', '-B', 'main']);
  return dest;
}

/** One repeat of a stage case into `work`. */
export async function runStage(c, { sample, repoRoot, work, bin, model, effort, baseline, personal, budgetUsd = 5, timeoutMs = 20 * 60 * 1000, log = () => {} }) {
  const above = ancestorInstructions(work);
  if (above.length) throw new Error(`the work folder is below instruction files the agent would read: ${above.join(', ')}; choose another --work`);
  const opts = { bin, model, effort, baseline, personal, budgetUsd, timeoutMs };
  const beforeBase = join(work, 'before-base', c.sample);
  log('  convert …');
  const convert = await runCase(c.convertCase, {
    sample, repoRoot, work: join(work, 'convert'), ...opts, log,
    // The checkout as the stage's step finds it: the before phase starts here.
    afterStep: (step, s, repo) => { if (step.id === c.before) onMain(repo, beforeBase); },
  });
  const sampleHead = convert.sample.head;
  const converted = join(work, 'convert', c.sample);
  const touched = convert.isolated && !convert.stopped ? changedSince(converted, sampleHead, ['src', 'test']) : [];
  const notComparable = convert.stopped ? `the convert run stopped: ${convert.stopped}` : touched.length ? `the convert run changed ${touched.join(', ')}` : null;
  const phases = { before: [], after: [] };
  if (convert.isolated && !notComparable && existsSync(beforeBase)) {
    const afterBase = onMain(converted, join(work, 'after-base', c.sample));
    for (const [phase, from] of [['before', beforeBase], ['after', afterBase]]) {
      for (const task of c.tasks) {
        log(`  ${phase} the stage: ${task.id} …`);
        const r = await runTask(task, { ...opts, from, work: join(work, phase, task.id), sampleHead, allowed: checkoutSkills(from) });
        log(`  ${phase} the stage: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.conventions?.length ? `, conventions ${r.conventions.map((x) => `${x.id} ${x.pass ? 'yes' : 'no'}`).join(', ')}` : ''}${r.effort ? ` in ${r.effort.seconds} s` : ''}`);
        phases[phase].push(r);
        if (!r.isolated) break;
      }
      if (phases[phase].some((r) => !r.isolated)) break;
    }
  }
  const tasks = [...phases.before, ...phases.after];
  const ran = convert.isolated && !notComparable;
  return {
    case: c.name,
    sample: { name: sample.name, head: sampleHead },
    model: convert.model,
    claudeCode: convert.claudeCode,
    isolated: convert.isolated && tasks.every((t) => t.isolated),
    isolationErrors: [...(convert.isolationErrors ?? []), ...tasks.flatMap((t) => t.isolationErrors ?? [])],
    headline: { before: ran ? phaseSummary(phases.before) : null, after: ran ? phaseSummary(phases.after) : null, notComparable },
    before: phases.before,
    convert,
    after: phases.after,
  };
}
