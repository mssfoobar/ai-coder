#!/usr/bin/env node
// The headline case's graders on a saved run: each task's checkout is graded
// again (the sample's tests, the hidden test, the task's requirements), and
// the before/after comparison is checked for a convert run that changed the
// code. Writes reward.json in the run folder; with --result, also updates
// that run's result file and its folder's summary.json.
//
//   node evals/cases/parcel-tracker-headline/tests/test.mjs <run folder> [--result <file>] [--case <name>]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { git } from '../../../lib/git.mjs';
import { gradeTask, savedStep } from '../../../lib/headline.mjs';
import { changedSince } from '../../../lib/measures.mjs';
import { loadCase } from '../../../lib/runner.mjs';
import { writeSummary } from '../../../run.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { result: { type: 'string' }, case: { type: 'string' } } });
const [folder] = positionals;
if (!folder) {
  console.error('usage: node tests/test.mjs <run folder> [--result <file>]');
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
// Grades any case with tasks: this one by default, another with --case.
const c = loadCase(values.case ? resolve(here, '..', '..', values.case) : resolve(here, '..'));
const root = resolve(here, '..', '..', '..', '..');
const sampleHead = git(join(folder, 'before-base', c.sample), ['rev-parse', 'HEAD']);
const converted = join(folder, 'convert', c.sample);
const touched = existsSync(converted) ? changedSince(converted, sampleHead, ['src', 'test']) : [];
const notComparable = touched.length ? `the convert run changed ${touched.join(', ')}` : null;

const graded = {};
for (const phase of ['before', 'after']) {
  graded[phase] = [];
  for (const task of c.tasks) {
    const checkout = join(folder, phase, task.id, 'checkout');
    if (!existsSync(checkout)) continue;
    const g = await gradeTask(task, checkout, sampleHead, savedStep(join(folder, phase, task.id)));
    graded[phase].push({ id: task.id, ...g });
    console.log(`${phase} ${task.id}: ${g.pass ? 'PASS' : 'FAIL'} (hidden ${g.hidden.pass ? 'pass' : 'fail'}, nothing broke ${g.nothingBroke ? 'yes' : 'no'}${g.requirements.map((r) => `, ${r.id} ${r.pass ? 'yes' : 'no'}`).join('')})`);
  }
}
if (notComparable) console.log(`after is not comparable: ${notComparable}`);
const all = [...graded.before, ...graded.after];
writeFileSync(join(folder, 'reward.json'), `${JSON.stringify({ reward: all.length ? all.filter((t) => t.pass).length / all.length : 0, notComparable, ...graded }, null, 2)}\n`);

if (values.result) {
  const record = JSON.parse(readFileSync(values.result, 'utf8'));
  const head = git(root, ['rev-parse', 'HEAD']);
  for (const phase of ['before', 'after']) {
    record[phase] = record[phase].map((t) => {
      const g = graded[phase].find((x) => x.id === t.id);
      return g ? { ...t, ...g, pass: t.finished && g.pass } : t;
    });
    const tasks = record[phase];
    const effort = tasks.map((t) => t.effort).filter(Boolean);
    if (phase === 'before' || (record.headline.after && !notComparable)) {
      record.headline[phase] = {
        ...record.headline[phase],
        passed: tasks.filter((t) => t.pass).length,
        of: tasks.length,
        seconds: effort.reduce((a, e) => a + e.seconds, 0),
      };
    }
  }
  if (notComparable) Object.assign(record.headline, { after: null, notComparable });
  record.regradedWith = head;
  writeFileSync(values.result, `${JSON.stringify(record, null, 2)}\n`);
  writeSummary(dirname(values.result));
  console.log(`updated ${values.result} and its summary.json`);
}
