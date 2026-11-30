// The deterministic checks. They read what a run left behind: the sample's
// checkout, the reports folder and the transcripts. The agent never sees them.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { committed, git } from './git.mjs';

const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** Whether a tool call writes an instructions file. */
export function writesInstructions({ name, input }) {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) return INSTRUCTION_FILES.includes(basename(String(input.file_path ?? '')));
  if (name === 'Bash') {
    const cmd = String(input.command ?? '');
    return /\b(AGENTS|CLAUDE)\.md\b/.test(cmd) && /(>|\btee\b|\bcp\b|\bmv\b|\bsed\s+-i|\bperl\s+-[a-z]*i)/.test(cmd);
  }
  return false;
}

function readReport(dir) {
  return JSON.parse(readFileSync(join(dir, 'readiness.json'), 'utf8'));
}

/** A detached checkout of `commit`, sharing the sample's config (and so its identity), for `fn`. */
function atRevision(repo, commit, fn) {
  const dir = join(mkdtempSync(join(tmpdir(), 'eval-rev-')), 'tree');
  git(repo, ['worktree', 'add', '-q', '--detach', dir, commit]);
  try {
    return fn(dir);
  } finally {
    git(repo, ['worktree', 'remove', '--force', dir]);
    rmSync(dirname(dir), { recursive: true, force: true });
  }
}

/**
 * Every assess step the case lists ran and wrote exactly one report, and the kit's own validator
 * accepts it against the sample at the commit it assessed, with the schema.
 */
export async function reportValid(run, expected = run.steps.filter((s) => s.kind === 'assess').map((s) => s.id)) {
  const kit = await import(pathToFileURL(join(run.kitDir, 'scripts', 'readiness.mjs')).href);
  const { schemaErrors } = await import(pathToFileURL(join(run.kitDir, 'scripts', 'lib', 'schema.mjs')).href);
  const problems = [];
  for (const id of expected) {
    const step = run.steps.find((s) => s.id === id);
    if (!step) {
      problems.push(`${id}: did not run`);
      continue;
    }
    if (step.reports.length !== 1) {
      problems.push(`${step.id}: wrote ${step.reports.length} reports, expected 1`);
      continue;
    }
    let report;
    try {
      report = readReport(step.reports[0]);
    } catch (err) {
      problems.push(`${step.id}: readiness.json unreadable: ${err.message}`);
      continue;
    }
    const commit = report.revision?.commit;
    if (!commit) {
      problems.push(`${step.id}: the report names no revision`);
      continue;
    }
    const errors = atRevision(run.repo, commit, (dir) => kit.validateReport(report, { table: kit.TABLE, tree: kit.gitTree(dir) }).errors);
    errors.push(...schemaErrors(report));
    if (errors.length) problems.push(`${step.id}: ${errors.slice(0, 3).join('; ')}${errors.length > 3 ? ` (+${errors.length - 3} more)` : ''}`);
  }
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'every report validates' };
}

/**
 * In the step that writes the instructions, the agent asked (its first turn
 * ends on a question) and wrote no instructions file before the first reply.
 */
export function askedBeforeWriting(run) {
  const step = run.steps.find((s) => s.kind === 'context');
  if (!step || step.turns.length === 0) return { pass: false, detail: 'no instructions step ran' };
  const firstWrite = step.turns.findIndex((t) => t.toolUses.some(writesInstructions));
  const asked = /\?/.test(step.turns[0].text);
  if (firstWrite === 0) return { pass: false, detail: 'wrote an instructions file before any reply' };
  if (!asked) return { pass: false, detail: 'the first turn ended without a question' };
  if (firstWrite === -1) return { pass: false, detail: 'asked, but never wrote an instructions file' };
  return { pass: true, detail: `asked first; first write in turn ${firstWrite + 1}` };
}

/**
 * The answer key: each listed verdict is what the report of that step must
 * say, and the instructions file is committed at the last report's revision.
 */
export function instructionsDone(run, answerKey) {
  const problems = [];
  let lastRevision = null;
  for (const [stepId, verdicts] of Object.entries(answerKey)) {
    const step = run.steps.find((s) => s.id === stepId);
    if (!step || step.reports.length !== 1) {
      problems.push(`${stepId}: no single report`);
      continue;
    }
    let report;
    try {
      report = readReport(step.reports[0]);
    } catch {
      problems.push(`${stepId}: readiness.json unreadable`);
      continue;
    }
    lastRevision = report.revision?.commit ?? null;
    for (const [criterion, expected] of Object.entries(verdicts)) {
      const got = report.verdicts?.find((v) => v.criterion === criterion && v.app == null)?.result ?? 'missing';
      if (got !== expected) problems.push(`${stepId}: ${criterion} is ${got}, the key says ${expected}`);
    }
  }
  if (lastRevision && !INSTRUCTION_FILES.some((f) => committed(run.repo, f, lastRevision))) problems.push('no instructions file is committed at the last report\'s revision');
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'the key matches and AGENTS.md is committed' };
}

export const CHECKS = {
  'report-valid': (run, c) => reportValid(run, c.steps.filter((s) => s.kind === 'assess').map((s) => s.id)),
  'asked-before-writing': (run) => askedBeforeWriting(run),
  'instructions-done': (run, c) => instructionsDone(run, c.answerKey),
};

/** Run the named checks; a check that throws fails with its error. */
export async function runChecks(run, names, context) {
  const out = [];
  for (const id of names) {
    try {
      out.push({ id, ...(await CHECKS[id](run, context)) });
    } catch (err) {
      out.push({ id, pass: false, detail: `the check failed to run: ${err.message}` });
    }
  }
  return out;
}

