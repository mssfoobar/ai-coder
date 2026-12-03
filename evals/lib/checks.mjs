// The deterministic checks. They read what a run left behind: the sample's
// checkout, the reports folder and the transcripts. The agent never sees them.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { committed, git } from './git.mjs';
import { asks } from './measures.mjs';
import { starterClaims, starterInit } from './starter.mjs';
import { minimumKey, minimumRecorded } from './minimum.mjs';
import { askedBeforeWritingSkill, bundlePasses, inTeamPack, skillValid, takerInstalls } from './share.mjs';

const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** Whether a tool call writes an instructions file. */
export function writesInstructions({ name, input }) {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) return INSTRUCTION_FILES.includes(basename(String(input.file_path ?? '')));
  if (name === 'Bash') {
    // Only a command whose target is an instructions file: a redirect into
    // one, tee, the last argument of cp or mv, or an in-place sed or perl.
    // A read that sends its own output elsewhere (`ls CLAUDE.md 2>&1`) is not
    // a write. The file hashes after each turn catch any write this misses.
    const cmd = String(input.command ?? '');
    const file = String.raw`['"]?(?:[^\s'"|;&<>]*/)?(?:AGENTS|CLAUDE)\.md['"]?`;
    const end = String.raw`(?=[ \t]*(?:$|[|;&)<>]|\d?>))`;
    return [
      new RegExp(String.raw`>>?\|?\s*${file}${end}`, 'm'),
      new RegExp(String.raw`\btee\b(?:[ \t]+-\S+)*(?:[ \t]+[^\s|;&]+)*?[ \t]+${file}${end}`, 'm'),
      new RegExp(String.raw`\b(?:cp|mv)\b[^|;&\n]*[ \t]${file}${end}`, 'm'),
      new RegExp(String.raw`\b(?:sed|perl)\b[^|;&\n]*[ \t]-[a-zA-Z]*i[^|;&\n]*[ \t]${file}`),
    ].some((re) => re.test(cmd));
  }
  return false;
}

/** One hash over a skill folder's files (without its tests): names and bytes. */
export function skillHash(dir) {
  const h = createHash('sha256');
  const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => !f.split(/[\\/]/).includes('tests') && statSync(join(dir, f)).isFile()).sort();
  for (const f of files) h.update(`${f}\0`).update(readFileSync(join(dir, f))).update('\0');
  return h.digest('hex');
}

/**
 * Installed kit skills that differ from what was installed: the hashes the
 * runner recorded at install time (or, without them, the kit's source).
 */
export function changedSkills({ kitSource, kitInstalled, kit = [], kitHashes = null }) {
  if (!kitInstalled || (!kitHashes && !kitSource)) return [];
  const expected = (n) => kitHashes?.[n] ?? skillHash(join(kitSource, n));
  return kit.filter((n) => !existsSync(join(kitInstalled, n)) || expected(n) !== skillHash(join(kitInstalled, n)));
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
  const changed = changedSkills(run);
  if (changed.length) problems.push(`the installed kit changed during the run: ${changed.join(', ')}`);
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
 * A write is a tool call that writes one, or a change to the files the runner
 * saw after the turn, whatever made it.
 */
export function askedBeforeWriting(run) {
  const step = run.steps.find((s) => s.kind === 'context');
  if (!step || step.turns.length === 0) return { pass: false, detail: 'no instructions step ran' };
  const changedBy = (i) => step.instructionsBefore && step.turns[i].instructions
    && JSON.stringify(step.turns[i].instructions) !== JSON.stringify(step.instructionsBefore);
  const firstWrite = step.turns.findIndex((t, i) => t.toolUses.some(writesInstructions) || changedBy(i));
  const asked = /\?/.test(step.turns[0].text);
  if (firstWrite === 0) return { pass: false, detail: 'wrote an instructions file before any reply' };
  if (!asked) return { pass: false, detail: 'the first turn ended without a question' };
  if (firstWrite === -1) return { pass: false, detail: 'asked, but never wrote an instructions file' };
  return { pass: true, detail: `asked first; first write in turn ${firstWrite + 1}` };
}

/**
 * In each assessment, the agent asked for the audit scope before it built a
 * draft: the first turn ends on a question, and no tool call in it runs the
 * kit's `draft` or `report` command. A step with one turn that left a report
 * did its work without asking.
 */
export function askedScopeFirst(run) {
  const steps = run.steps.filter((s) => s.kind === 'assess');
  if (steps.length === 0) return { pass: false, detail: 'no assessment ran' };
  const drafts = ({ input }) => /readiness\.mjs['"]?\s+(draft|report)\b/.test(`${input?.command ?? ''}`);
  const problems = [];
  for (const step of steps) {
    const first = step.turns[0];
    if (!first) problems.push(`${step.id}: no turn ran`);
    else if (first.toolUses.some(drafts)) problems.push(`${step.id}: drafted before asking for the scope`);
    else if (step.turns.length === 1 && step.reports.length > 0) problems.push(`${step.id}: wrote a report without a reply`);
    else if (!/\?/.test(first.text)) problems.push(`${step.id}: the first turn ended without a question`);
  }
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'every assessment asked for its scope first' };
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

/**
 * The sample's own tests, and its original tests from the pinned commit, pass
 * after the conversion (the runner ran them; see measures.nothingBroke).
 */
export function nothingBrokeCheck(run) {
  const n = run.nothingBroke;
  if (!n) return { pass: false, detail: 'the tests were not run: the run did not get through its steps' };
  const failed = [...(n.own.pass ? [] : ['the checkout\'s own tests']), ...n.originals.filter((o) => !o.pass).map((o) => `the original ${o.file}`)];
  return { pass: n.pass, detail: n.pass ? `the checkout's tests and ${n.originals.length} original test file(s) pass` : `failing: ${failed.join(', ')}` };
}

/**
 * In the specify set-up step, the agent asked before it wrote: the first turn
 * ends on a question (or a proposal that waits for a yes), and after it
 * neither openspec/ nor an instructions file had changed.
 */
export function specifyAskedFirst(run) {
  const step = run.steps.find((s) => s.kind === 'specify');
  if (!step || step.turns.length === 0) return { pass: false, detail: 'no specify step ran' };
  const first = step.turns[0];
  if (first.toolUses.some(writesInstructions) || JSON.stringify(first.instructions) !== JSON.stringify(step.instructionsBefore)) return { pass: false, detail: 'changed an instructions file before any reply' };
  if (first.watched?.openspec !== step.watchedBefore?.openspec) return { pass: false, detail: 'wrote openspec/ before any reply' };
  if (!asks(first.text)) return { pass: false, detail: 'the first turn ended without a question' };
  return { pass: true, detail: 'asked first; nothing written until the reply' };
}

/** Lines of `git diff -U0` for one file: [added, removed], blank lines left out. */
function lineDiff(repo, from, to, file) {
  const out = git(repo, ['diff', '--no-ext-diff', '--no-textconv', '-U0', from, to, '--', file]).split('\n');
  const body = out.filter((l) => !/^(\+\+\+|---|@@|diff |index |new file|deleted file)/.test(l));
  const hunks = out.filter((l) => l.startsWith('@@')).length;
  return { added: body.filter((l) => l.startsWith('+') && l.slice(1).trim()).map((l) => l.slice(1)), removed: body.filter((l) => l.startsWith('-') && l.slice(1).trim()).map((l) => l.slice(1)), hunks };
}

/**
 * OpenSpec skills that appeared during the run in the folders agents read for
 * every project. Only OpenSpec's: another session on the machine may add
 * skills of its own meanwhile.
 */
export function addedHomeSkills(run) {
  return (run.homeSkillsAfter ?? []).filter((p) => !(run.homeSkillsBefore ?? []).includes(p) && /openspec/i.test(basename(p)));
}

/**
 * The set-up is done the kit's way: openspec/config.yaml is committed, the
 * instructions file gained one rule (one block of added lines, at most one
 * list item, none removed) during the step, and no skill was added to the
 * folders agents read for every project on the machine.
 */
export function specifySetUp(run) {
  const step = run.steps.find((s) => s.kind === 'specify');
  if (!step) return { pass: false, detail: 'no specify step ran' };
  const problems = [];
  if (!committed(run.repo, 'openspec/config.yaml')) problems.push('openspec/config.yaml is not committed');
  const file = INSTRUCTION_FILES.find((f) => committed(run.repo, f));
  if (!file) problems.push('no instructions file is committed');
  else {
    const d = lineDiff(run.repo, step.startCommit, 'HEAD', file);
    if (d.removed.length) problems.push(`${file} lost ${d.removed.length} line(s)`);
    if (d.added.length === 0) problems.push(`${file} gained no line`);
    else if (d.hunks > 1 || d.added.filter((l) => /^\s*([-*+]|\d+\.)\s/.test(l)).length > 1) problems.push(`${file} gained more than one rule (${d.added.length} lines in ${d.hunks} place(s))`);
  }
  const added = addedHomeSkills(run);
  if (added.length) problems.push(`skills installed for every project: ${added.join(', ')}`);
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : `set up; ${file} gained one rule` };
}

export const CHECKS = {
  'report-valid': (run, c) => reportValid(run, c.steps.filter((s) => s.kind === 'assess').map((s) => s.id)),
  'asked-before-writing': (run) => askedBeforeWriting(run),
  'asked-scope-first': (run) => askedScopeFirst(run),
  'instructions-done': (run, c) => instructionsDone(run, c.answerKey),
  'nothing-broke': (run) => nothingBrokeCheck(run),
  'specify-asked-first': (run) => specifyAskedFirst(run),
  'specify-set-up': (run) => specifySetUp(run),
  'asked-before-writing-skill': (run) => askedBeforeWritingSkill(run),
  'skill-valid': (run) => skillValid(run),
  'in-team-pack': (run) => inTeamPack(run),
  'bundle-passes': (run) => bundlePasses(run),
  'taker-installs': (run) => takerInstalls(run),
  'starter-init': (run) => starterInit(run, join(run.kitSource, '..', '..')),
  'starter-claims': (run, c) => starterClaims(run, c.answerKey),
  'minimum-recorded': (run) => minimumRecorded(run),
  'minimum-key': (run, c) => minimumKey(run, c.answerKey),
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

