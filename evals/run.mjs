#!/usr/bin/env node
// Run a case of the AI Coder evals on this machine, with your Claude Code
// subscription login. See evals/README.md.
//
//   node evals/run.mjs <case> [--runs 3] [--model sonnet] [--effort medium]
//                      [--work <dir>] [--budget-usd 5] [--oracle] [--no-save]
//
// A case with tasks (parcel-tracker-headline) runs them on the sample before
// AI Coder, then its convert case, then the tasks again.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runHeadline } from './lib/headline.mjs';
import { agreement } from './lib/minimum.mjs';
import { runStage } from './lib/stage.mjs';
import { kitVersion } from './lib/kit.mjs';
import { baselineSkills, loadCase, personalSkills, runCase } from './lib/runner.mjs';
import { loadSample } from './lib/sample.mjs';
import { runStarterTasks } from './lib/starter.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

export function resultPath({ resultsDir, kit, caseName, startedAt, n }) {
  return join(resultsDir, kit.id, caseName, `${startedAt.replace(/[:.]/g, '-')}-run${n}.json`);
}

const rate = (list, pred) => `${list.filter(pred).length}/${list.length}`;
const mean = (xs) => (xs.length ? Number((xs.reduce((a, x) => a + x, 0) / xs.length).toFixed(2)) : null);
const totalTokens = (t) => (t ? t.input + t.cacheRead + t.cacheWrite + t.output : 0);

/** Pass rates over convert runs, per check and overall, with the measures and each run's cost. */
export function summarize(results) {
  const ids = results[0]?.checks.map((c) => c.id) ?? [];
  const m = results.map((r) => r.measures).filter(Boolean);
  return {
    runs: results.length,
    passed: rate(results, (r) => r.passed),
    checks: Object.fromEntries(ids.map((id) => [id, rate(results, (r) => r.checks.find((c) => c.id === id)?.pass)])),
    measures: m.length ? {
      startHereClosed: m.map((x) => x.readiness?.startHereClosed ?? null),
      passRateDelta: m.map((x) => x.readiness?.passRateDelta ?? null),
      questions: m.map((x) => x.effort.questions),
      replies: m.map((x) => x.effort.replies),
      denials: m.map((x) => x.effort.denials),
      nothingBroke: rate(m, (x) => x.nothingBroke?.pass),
    } : null,
    perRun: results.map((r) => ({ passed: r.passed, wallSeconds: r.wallSeconds, tokens: r.tokens, apiPriceUsd: r.apiPriceUsd })),
    // A minimum case: whether the runs gave each item the same result.
    ...(results.some((r) => r.measures && 'minimum' in r.measures) ? { agreement: agreement(results.map((r) => r.measures?.minimum ?? null)) } : {}),
  };
}

/** The headline over repeats: each task's pass rate before and after, and the effort per task. */
export function summarizeHeadline(results) {
  // A repeat whose convert run stopped ran no task: take the ids from one that did.
  const ids = (results.find((r) => r.before?.length) ?? results[0])?.before.map((t) => t.id) ?? [];
  const phase = (key) => {
    const runs = results.filter((r) => (key === 'before' ? r.headline?.before : r.headline?.after));
    const tasks = runs.flatMap((r) => r[key]);
    return {
      runs: runs.length,
      tasks: Object.fromEntries(ids.map((id) => [id, rate(runs, (r) => r[key].find((t) => t.id === id)?.pass)])),
      passed: `${tasks.filter((t) => t.pass).length}/${runs.length * ids.length}`,
      meanSecondsPerTask: mean(tasks.map((t) => t.effort?.seconds).filter((x) => x !== undefined)),
      meanTokensPerTask: mean(tasks.filter((t) => t.effort).map((t) => totalTokens(t.effort.tokens))),
      meanApiPriceUsdPerTask: mean(tasks.filter((t) => t.effort).map((t) => t.effort.apiPriceUsd)),
      questions: tasks.reduce((a, t) => a + (t.effort?.questions ?? 0), 0),
      replies: tasks.reduce((a, t) => a + (t.effort?.replies ?? 0), 0),
      denials: tasks.reduce((a, t) => a + (t.effort?.denials ?? 0), 0),
      // How the work was done: each task's conventions all held, and each grade on its own.
      conventions: Object.fromEntries(ids.filter((id) => runs.some((r) => r[key].find((t) => t.id === id)?.conventions?.length)).map((id) => [id, rate(runs, (r) => r[key].find((t) => t.id === id)?.conventionsPass)])),
      grades: Object.fromEntries([...new Set(tasks.flatMap((t) => (t.conventions ?? []).map((g) => g.id)))].map((g) => {
        const all = tasks.flatMap((t) => (t.conventions ?? []).filter((x) => x.id === g));
        return [g, rate(all, (x) => x.pass)];
      })),
      // A share case: whether the team's own skill loaded in the task's session, and whether the agent used it.
      ...(tasks.some((t) => t.teamSkills) ? { teamSkills: {
        loaded: rate(tasks.filter((t) => t.teamSkills), (t) => t.teamSkills.every((s) => s.loaded)),
        used: rate(tasks.filter((t) => t.teamSkills), (t) => t.teamSkills.some((s) => s.used)),
      } } : {}),
    };
  };
  const converts = results.map((r) => r.convert).filter(Boolean);
  const notComparable = results.map((r) => r.headline?.notComparable).filter(Boolean);
  return { runs: results.length, before: phase('before'), after: phase('after'), notComparable, convert: converts.length ? summarize(converts) : null };
}

/** Rewrite summary.json beside a case's result files, from every real run of that kit version. */
export function writeSummary(dir) {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'summary.json').sort() : [];
  // Only real, graded runs: a run that was not isolated was never graded.
  const results = files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))).filter((r) => !r.oracle && r.isolated !== false);
  if (!results.length) return null;
  const summary = { files, ...(results[0].before ? summarizeHeadline(results) : summarize(results)) };
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

const USAGE = 'usage: node evals/run.mjs <case> [--runs 3] [--model sonnet] [--effort medium] [--work <dir>] [--budget-usd 5] [--oracle] [--no-save]';

function printConvert(r) {
  for (const ch of r.checks) console.log(`  ${ch.pass ? 'PASS' : 'FAIL'} ${ch.id}: ${ch.detail}`);
  const input = r.tokens.input + r.tokens.cacheRead + r.tokens.cacheWrite;
  console.log(`  ${r.wallSeconds} s, ${input} input and ${r.tokens.output} output tokens, about $${r.apiPriceUsd} at API prices`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      runs: { type: 'string', default: '3' },
      model: { type: 'string', default: 'sonnet' },
      effort: { type: 'string', default: 'medium' },
      work: { type: 'string' },
      'budget-usd': { type: 'string', default: '5' },
      oracle: { type: 'boolean', default: false },
      'no-save': { type: 'boolean', default: false },
      agent: { type: 'string' },
    },
  });
  const [caseName] = positionals;
  if (!caseName) {
    console.error(USAGE);
    process.exit(2);
  }
  // A stand-in outside skill is unchecked: it is for the runner's tests only.
  if (!values.oracle && !values.agent && process.env.AI_CODER_EVAL_OUTSIDE_DIR) {
    console.error('AI_CODER_EVAL_OUTSIDE_DIR is set: a real run uses the registry\'s pinned outside skills; unset it');
    process.exit(2);
  }
  const c = loadCase(join(here, 'cases', caseName));
  if (!values.oracle && !values.agent && process.env.AI_CODER_EVAL_INIT_PACK) {
    console.error('AI_CODER_EVAL_INIT_PACK is set: a real run initialises with the kit\'s own pack; unset it');
    process.exit(2);
  }
  // A starter case has no sample: aikit init makes its repository.
  const sample = c.sample ? loadSample(join(here, 'samples', c.sample)) : null;
  // --oracle swaps the agent for the case's known-good solution: it proves the
  // runner and the checks with no tokens. --agent is for tests.
  const bin = values.oracle ? join(c.dir, 'solution', 'agent.mjs') : (values.agent ?? 'claude');
  const work = values.work ? resolve(values.work) : mkdtempSync(join(tmpdir(), 'ai-coder-eval-'));
  mkdirSync(work, { recursive: true });
  const kit = kitVersion(repoRoot, c.kit);
  const opts = { model: values.model, effort: values.effort };
  console.log(`case ${c.name}, kit ${kit.id}, ${opts.model} at ${opts.effort}, work folder ${work}`);
  const personal = personalSkills();
  const baseline = await baselineSkills({ bin, ...opts, dir: join(work, 'baseline') });
  const results = [];
  for (let n = 1; n <= Number(values.runs); n++) {
    console.log(`run ${n}`);
    const startedAt = new Date().toISOString();
    const run = c.before ? runStage : c.tasks && c.init ? runStarterTasks : c.tasks ? runHeadline : runCase;
    const r = await run(c, {
      sample, repoRoot, work: join(work, `run-${n}`), bin, ...opts, baseline, personal,
      budgetUsd: Number(values['budget-usd']), log: console.log,
    });
    const record = { kit: { commit: kit.commit, dirty: kit.dirty, skills: kit.skills }, oracle: values.oracle, startedAt, ...r };
    results.push(record);
    if (c.tasks) {
      if (r.convert) printConvert(r.convert);
      const h = r.headline ?? {};
      console.log(`  headline: before ${h.before ? `${h.before.passed}/${r.before.length}` : 'not run'} tasks pass, after ${h.after ? `${h.after.passed}/${r.after.length}` : 'not run'}${h.before?.conventionsOf ? `; conventions before ${h.before.conventionsPassed}/${h.before.conventionsOf}, after ${h.after?.conventionsPassed ?? 0}/${h.after?.conventionsOf ?? 0}` : ''}`);
    } else {
      printConvert(r);
    }
    if (!values['no-save']) {
      const file = resultPath({ resultsDir: join(here, 'results'), kit, caseName: c.name, startedAt: record.startedAt, n });
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
      console.log(`  result: ${file}`);
      writeSummary(dirname(file));
    }
    if (!r.isolated) {
      console.error(`stopped: the run was not isolated: ${(r.isolationErrors ?? r.convert?.isolationErrors ?? []).join('; ')}`);
      process.exit(1);
    }
  }
  console.log(JSON.stringify(c.tasks ? summarizeHeadline(results) : summarize(results), null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
