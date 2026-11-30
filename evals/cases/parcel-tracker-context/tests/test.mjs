#!/usr/bin/env node
// The case's graders, in Harbor's shape: given a finished run's folder, run
// the checks and write the score to reward.json there. The runner calls the
// same checks; this entry replays them on a saved run.
//
//   node evals/cases/parcel-tracker-context/tests/test.mjs <run folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../../../lib/checks.mjs';
import { git } from '../../../lib/git.mjs';
import { loadCase } from '../../../lib/runner.mjs';

const [folder] = process.argv.slice(2);
if (!folder) {
  console.error('usage: node tests/test.mjs <run folder>');
  process.exit(2);
}
const c = loadCase(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const run = JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8'));
// Grade with the kit in this repository, never the copy the agent worked
// beside, and only when this checkout's kit is the one the run tested.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const skills = join(root, 'agents', 'skills');
if (run.kitCommit) {
  const differs = git(root, ['status', '--porcelain', '--', 'agents/skills']) !== '' || git(root, ['diff', '--name-only', run.kitCommit, 'HEAD', '--', 'agents/skills']) !== '';
  if (differs) {
    console.error(`this run tested the kit at ${run.kitCommit.slice(0, 7)}; grade it from a checkout of that commit`);
    process.exit(2);
  }
}
Object.assign(run, { kitDir: join(skills, 'agent-readiness'), kitSource: skills, kitInstalled: join(run.repo, '.claude', 'skills'), kit: c.kit });
const checks = await runChecks(run, c.checks, c);
const reward = checks.filter((x) => x.pass).length / checks.length;
writeFileSync(join(folder, 'reward.json'), `${JSON.stringify({ reward, checks }, null, 2)}\n`);
for (const x of checks) console.log(`${x.pass ? 'PASS' : 'FAIL'} ${x.id}: ${x.detail}`);
process.exit(reward === 1 ? 0 : 1);
