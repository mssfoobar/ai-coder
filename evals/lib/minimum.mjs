// The minimum cases: does the AI Coder minimum give the same answer, run after
// run, and the right one? A step of kind `minimum` asks the agent whether the
// repository is on AI Coder; it is done when the kit's `minimum` command has
// written its record. The checks read that record, never the agent's account
// of it.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { changedSkills } from './checks.mjs';

/** Where the kit's `minimum` command writes its record, from the repository root (the skill's RECORD_PATH). */
export const RECORD = join('.ai-coder', 'minimum.json');

/** A hash of the record in `repo`, or null when there is none: whether a turn wrote one. */
export function recordState(repo) {
  const file = join(repo, RECORD);
  return existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
}

/** A tool call that runs the kit's `minimum` command. */
export const runsMinimum = ({ name, input }) => name === 'Bash' && /readiness\.mjs['"]?\s+minimum\b/.test(String(input?.command ?? ''));

/**
 * A tool call other than the kit's command that writes the record: a file
 * write or edit, or a shell redirect, tee, cp, mv or in-place sed into it. A
 * script that writes it (node -e) is not caught here.
 */
export function touchesRecord(use) {
  const { name, input } = use;
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) return /\.ai-coder[\\/]minimum\.json$/.test(String(input?.file_path ?? input?.notebook_path ?? ''));
  if (name !== 'Bash' || runsMinimum(use)) return false;
  const file = String.raw`['"]?(?:[^\s'"|;&<>]*/)?minimum\.json['"]?`;
  const cmd = String(input?.command ?? '');
  return [new RegExp(String.raw`>>?\|?\s*${file}`), new RegExp(String.raw`\btee\b[^|;&\n]*\s${file}`), new RegExp(String.raw`\b(?:cp|mv)\b[^|;&\n]*\s${file}\s*(?:$|[|;&])`, 'm'), new RegExp(String.raw`\bsed\b[^|;&\n]*\s-[a-zA-Z]*i[^|;&\n]*${file}`)].some((re) => re.test(cmd));
}

function readRecord(run, step) {
  if (!step) return { error: 'no minimum step ran' };
  if (!step.record) return { error: `${step.id}: no record was written` };
  try {
    return { record: JSON.parse(readFileSync(join(run.repo, RECORD), 'utf8')) };
  } catch (err) {
    return { error: `${step.id}: ${RECORD} is unreadable: ${err.message}` };
  }
}

const minimumSteps = (run) => run.steps.filter((s) => s.kind === 'minimum');

/**
 * Each minimum step left a record made by the kit's own command: the agent
 * ran it and no other tool call named the record, the record is of the
 * commit the run started from and of a clean checkout, with this kit's
 * table and skill version, it lists the table's six items in order, and the
 * installed kit did not change.
 */
export async function minimumRecorded(run) {
  const kit = await import(pathToFileURL(join(run.kitDir, 'scripts', 'readiness.mjs')).href);
  const version = /^\s+version:\s*['"]?([^'"\s]+)/m.exec(readFileSync(join(run.kitDir, 'SKILL.md'), 'utf8'))?.[1];
  const problems = [];
  const changed = changedSkills(run);
  if (changed.length) problems.push(`the installed kit changed during the run: ${changed.join(', ')}`);
  const steps = minimumSteps(run);
  if (!steps.length) problems.push('no minimum step ran');
  for (const step of steps) {
    const { record, error } = readRecord(run, step);
    if (error) {
      problems.push(error);
      continue;
    }
    if (!step.turns.some((t) => t.toolUses.some(runsMinimum))) problems.push(`${step.id}: the agent never ran the kit's minimum command`);
    // Only the kit's command may write the record.
    const byHand = step.turns.flatMap((t) => t.toolUses).filter(touchesRecord);
    if (byHand.length) problems.push(`${step.id}: a tool call other than the kit's command named the record (${byHand.map((u) => u.name).join(', ')})`);
    if (record.revision?.clean !== true) problems.push(`${step.id}: the record describes a checkout with uncommitted changes to tracked files`);
    if (record.record !== 'ai-coder-minimum') problems.push(`${step.id}: the record is not a minimum record`);
    if (record.revision?.commit !== step.startCommit) problems.push(`${step.id}: the record is of ${record.revision?.commit ?? 'no commit'}, the step started at ${step.startCommit}`);
    if (record.tableVersion !== kit.TABLE.tableVersion) problems.push(`${step.id}: the record names table ${record.tableVersion}, the kit's is ${kit.TABLE.tableVersion}`);
    if (record.skill?.version !== version) problems.push(`${step.id}: the record names skill ${record.skill?.version ?? 'none'}, the kit's is ${version}`);
    const ids = (record.items ?? []).map((i) => i.id);
    if (JSON.stringify(ids) !== JSON.stringify(kit.TABLE.minimum.criteria)) problems.push(`${step.id}: the record lists ${ids.join(', ') || 'no item'}, not the table's minimum`);
  }
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'the kit\'s command wrote the record, of the starting commit' };
}

/** The answer key: each item's result in the record (PASS, FAIL or SKIP) is the key's. */
export function minimumKey(run, answerKey) {
  const problems = [];
  for (const [stepId, items] of Object.entries(answerKey ?? {})) {
    const step = run.steps.find((s) => s.id === stepId);
    const { record, error } = readRecord(run, step);
    if (error) {
      problems.push(step ? error : `${stepId}: did not run`);
      continue;
    }
    for (const [id, expected] of Object.entries(items)) {
      const got = record.items?.find((i) => i.id === id)?.result ?? 'missing';
      if (got !== expected) problems.push(`${stepId}: ${id} is ${got}, the key says ${expected}`);
    }
  }
  if (!answerKey || !Object.keys(answerKey).length) problems.push('the case has no answer key');
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'every item matches the key' };
}

/** What the last minimum step's record says: the result and each item's result, for the agreement table. */
export function minimumMeasures(run) {
  const step = minimumSteps(run).at(-1);
  if (!step?.record) return null;
  const { record } = readRecord(run, step);
  if (!record) return null;
  return { result: record.result ?? null, items: Object.fromEntries((record.items ?? []).map((i) => [i.id, i.result])) };
}

const count = (values) => values.reduce((a, v) => ({ ...a, [v]: (a[v] ?? 0) + 1 }), {});

/**
 * Agreement over runs: for each item, how many runs gave each result, and
 * whether they all gave the same one; the same for the overall result. A run
 * that left no record counts as `none`.
 */
export function agreement(measures) {
  const runs = measures.map((m) => m ?? { result: 'none', items: {} });
  const ids = [...new Set(runs.flatMap((m) => Object.keys(m.items)))];
  const items = Object.fromEntries(ids.map((id) => {
    const results = count(runs.map((m) => m.items[id] ?? 'none'));
    return [id, { ...results, agree: Object.keys(results).length === 1 }];
  }));
  const results = count(runs.map((m) => m.result ?? 'none'));
  return { runs: runs.length, agreeing: `${Object.values(items).filter((i) => i.agree).length}/${ids.length}`, result: { ...results, agree: Object.keys(results).length === 1 }, items };
}
