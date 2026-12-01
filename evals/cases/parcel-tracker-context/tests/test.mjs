#!/usr/bin/env node
// The case's graders, in Harbor's shape: given a finished run's folder, run
// the checks and write the score to reward.json there. The runner calls the
// same checks; this entry replays them on a saved run.
//
//   node evals/cases/parcel-tracker-context/tests/test.mjs <run folder> [--result <file>]
//
// With --result, it also updates that run's result file (its checks and
// `passed`, with `regradedWith` naming this commit) and its folder's summary.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChecks, skillHash } from '../../../lib/checks.mjs';
import { git } from '../../../lib/git.mjs';
import { loadCase } from '../../../lib/runner.mjs';
import { writeSummary } from '../../../run.mjs';

const { values, positionals: [folder] } = parseArgs({ allowPositionals: true, options: { result: { type: 'string' } } });
if (!folder) {
  console.error('usage: node tests/test.mjs <run folder> [--result <file>]');
  process.exit(2);
}
const c = loadCase(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const run = JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8'));
// Grade with the kit in this repository, never the copy the agent worked
// beside, and only when this checkout's kit is the one the run tested: the
// same content as the skills installed for it (committed or not).
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const skills = join(root, 'agents', 'skills');
const refuse = (why) => {
  console.error(`${why}; grade it from a checkout of the kit it tested`);
  process.exit(2);
};
if (run.kitHashes) {
  const differ = c.kit.filter((n) => skillHash(join(skills, n)) !== run.kitHashes[n]);
  if (differ.length) refuse(`this run tested other versions of ${differ.join(', ')}`);
} else if (run.kitCommit) {
  // An older run with no hashes: compare commits. run.json sits beside the
  // agent's folder, so take only a full commit id.
  if (!/^[0-9a-f]{40}$/.test(run.kitCommit)) refuse('run.json names no valid kit commit');
  if (git(root, ['status', '--porcelain', '--', 'agents/skills']) !== '' || git(root, ['diff', '--name-only', run.kitCommit, 'HEAD', '--', 'agents/skills']) !== '') refuse(`this run tested the kit at ${run.kitCommit.slice(0, 7)}`);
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
process.exit(reward === 1 ? 0 : 1);
