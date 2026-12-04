// Grading a saved run again, for a case whose tests/test.mjs calls this: run
// the case's checks on the run's folder and write the score to reward.json
// there. With --result, also update that run's result file (its checks and
// `passed`, with `regradedWith` naming this commit) and its summary.json.
// Returns the exit code: 0 when every check passes.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runChecks, skillHash } from './checks.mjs';
import { git } from './git.mjs';
import { loadCase } from './runner.mjs';
import { writeSummary } from '../run.mjs';

export async function regrade(caseDir, argv) {
  const { values, positionals: [folder] } = parseArgs({ args: argv, allowPositionals: true, options: { result: { type: 'string' } } });
  if (!folder) {
    console.error('usage: node tests/test.mjs <run folder> [--result <file>]');
    return 2;
  }
  const c = loadCase(caseDir);
  const run = JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8'));
  // Grade with the kit in this repository, never the copy the agent worked
  // beside, and only when this checkout's kit is the one the run tested.
  const root = resolve(caseDir, '..', '..', '..');
  const skills = join(root, 'agents', 'skills');
  // The grade must be the commit's: refuse uncommitted changes to the case or the graders.
  const dirty = git(root, ['status', '--porcelain', '--', relative(root, caseDir), 'evals/lib', 'agents/skills']);
  if (dirty) {
    console.error(`uncommitted changes to the case, the graders or the kit:\n${dirty}\ncommit them first, so the result names the commit that graded it`);
    return 2;
  }
  const differ = c.kit.filter((n) => skillHash(join(skills, n)) !== run.kitHashes?.[n]);
  if (differ.length) {
    console.error(`this run tested other versions of ${differ.join(', ')}; grade it from a checkout of the kit it tested`);
    return 2;
  }
  Object.assign(run, { kitDir: join(skills, 'agent-readiness'), kitSource: skills, kitInstalled: join(run.repo, '.claude', 'skills'), kit: c.kit });
  const checks = await runChecks(run, c.checks, c);
  const reward = checks.filter((x) => x.pass).length / checks.length;
  writeFileSync(join(folder, 'reward.json'), `${JSON.stringify({ reward, checks }, null, 2)}\n`);
  for (const x of checks) console.log(`${x.pass ? 'PASS' : 'FAIL'} ${x.id}: ${x.detail}`);
  if (values.result) {
    const record = JSON.parse(readFileSync(values.result, 'utf8'));
    Object.assign(record, { checks, passed: checks.every((x) => x.pass), regradedWith: git(root, ['rev-parse', 'HEAD']) });
    writeFileSync(values.result, `${JSON.stringify(record, null, 2)}\n`);
    writeSummary(dirname(resolve(values.result)));
    console.log(`updated ${values.result} and its summary.json`);
  }
  return reward === 1 ? 0 : 1;
}
