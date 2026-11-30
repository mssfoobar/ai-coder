#!/usr/bin/env node
// Run a case of the AI Coder evals on this machine, with your Claude Code
// subscription login. See evals/README.md.
//
//   node evals/run.mjs <case> [--runs 3] [--model sonnet] [--effort medium]
//                      [--work <dir>] [--budget-usd 5] [--oracle] [--no-save]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { kitVersion } from './lib/kit.mjs';
import { baselineSkills, loadCase, personalSkills, runCase } from './lib/runner.mjs';
import { loadSample } from './lib/sample.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

export function resultPath({ resultsDir, kit, caseName, startedAt, n }) {
  return join(resultsDir, kit.id, caseName, `${startedAt.replace(/[:.]/g, '-')}-run${n}.json`);
}

/** Pass rates over the runs, per check and overall, with each run's cost. */
export function summarize(results) {
  const ids = results[0]?.checks.map((c) => c.id) ?? [];
  const rate = (pred) => `${results.filter(pred).length}/${results.length}`;
  return {
    runs: results.length,
    passed: rate((r) => r.passed),
    checks: Object.fromEntries(ids.map((id) => [id, rate((r) => r.checks.find((c) => c.id === id)?.pass)])),
    perRun: results.map((r) => ({ passed: r.passed, wallSeconds: r.wallSeconds, tokens: r.tokens, apiPriceUsd: r.apiPriceUsd })),
  };
}

const USAGE = 'usage: node evals/run.mjs <case> [--runs 3] [--model sonnet] [--effort medium] [--work <dir>] [--budget-usd 5] [--oracle] [--no-save]';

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
  const c = loadCase(join(here, 'cases', caseName));
  const sample = loadSample(join(here, 'samples', c.sample));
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
    const r = await runCase(c, {
      sample, repoRoot, work: join(work, `run-${n}`), bin, ...opts, baseline, personal,
      budgetUsd: Number(values['budget-usd']), log: console.log,
    });
    const record = { kit: { commit: kit.commit, dirty: kit.dirty, skills: kit.skills }, oracle: values.oracle, ...r };
    results.push(record);
    for (const ch of r.checks) console.log(`  ${ch.pass ? 'PASS' : 'FAIL'} ${ch.id}: ${ch.detail}`);
    const input = r.tokens.input + r.tokens.cacheRead + r.tokens.cacheWrite;
    console.log(`  ${r.wallSeconds} s, ${input} input and ${r.tokens.output} output tokens, about $${r.apiPriceUsd} at API prices`);
    if (!values['no-save']) {
      const file = resultPath({ resultsDir: join(here, 'results'), kit, caseName: c.name, startedAt: r.startedAt, n });
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
      console.log(`  result: ${file}`);
    }
    if (!r.isolated) {
      console.error(`stopped: the run was not isolated: ${r.isolationErrors.join('; ')}`);
      process.exit(1);
    }
  }
  console.log(JSON.stringify(summarize(results), null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
