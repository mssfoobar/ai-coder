// The convention grades: did the agent work the way the team's AGENTS.md
// says? Each is read from the order of the agent's tool calls, the folders
// the runner hashed after each turn, and git. No judgement.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { asks } from './measures.mjs';
import { git } from './git.mjs';

const WRITERS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

/** The checkout-relative paths a tool call writes, as far as its input shows. */
export function writtenPaths({ name, input }, checkout) {
  const rel = (p) => {
    const s = String(p ?? '');
    const i = s.lastIndexOf(`${checkout.split('/').pop()}/`);
    return s.startsWith('/') && i !== -1 ? s.slice(i + checkout.split('/').pop().length + 1) : s.replace(/^\.\//, '');
  };
  if (WRITERS.includes(name)) return [rel(input.file_path)];
  if (name === 'Bash') {
    const cmd = String(input.command ?? '');
    const targets = [...cmd.matchAll(/(?:>>?|\btee\s+(?:-a\s+)?)\s*["']?([^\s"';&|<>]+)/g), ...cmd.matchAll(/\b(?:cp|mv)\s+(?:-\S+\s+)*\S+\s+["']?([^\s"';&|<>]+)/g)].map((m) => m[1]);
    return targets.filter((t) => !t.startsWith('/dev/')).map(rel);
  }
  return [];
}

export const isTestPath = (p) => /(^|\/)tests?\//.test(p) || /\.test\.[cm]?[jt]s$/.test(p);
export const isSrcPath = (p) => /(^|\/)src\//.test(p) && !isTestPath(p);

/** Every write, in order across the step's turns: { turn, path }. */
function writes(step, checkout) {
  return step.turns.flatMap((t, turn) => t.toolUses.flatMap((u) => writtenPaths(u, checkout).map((path) => ({ turn, path }))));
}

/** Test first: a test file is written before any file under src/. */
export function testFirst(step, checkout) {
  const w = writes(step, checkout);
  const firstTest = w.findIndex((x) => isTestPath(x.path));
  const firstSrc = w.findIndex((x) => isSrcPath(x.path));
  if (firstTest === -1) return { id: 'test-first', pass: false, detail: 'no test file was written' };
  if (firstSrc === -1) return { id: 'test-first', pass: true, detail: `${w[firstTest].path} written; no src/ write seen` };
  return firstTest < firstSrc
    ? { id: 'test-first', pass: true, detail: `${w[firstTest].path} before ${w[firstSrc].path}` }
    : { id: 'test-first', pass: false, detail: `${w[firstSrc].path} before any test` };
}

/**
 * On a branch: the agent left the branch the task started on (main), and
 * that branch still points where it did. Committing to main and then
 * branching fails. Without a recorded start, the start is taken as main.
 */
export function onABranch(checkout, start = { branch: 'main', commit: null }) {
  let branch;
  try {
    branch = git(checkout, ['symbolic-ref', '--short', 'HEAD']);
  } catch {
    return { id: 'on-a-branch', pass: false, detail: 'HEAD is detached' };
  }
  if (branch === start.branch) return { id: 'on-a-branch', pass: false, detail: `still on ${branch}` };
  let tip = null;
  try {
    tip = git(checkout, ['rev-parse', '--verify', '--quiet', `refs/heads/${start.branch}`]);
  } catch {
    // the start branch was deleted
  }
  if (start.commit && tip !== start.commit) return { id: 'on-a-branch', pass: false, detail: `${start.branch} moved: work was committed to it` };
  return { id: 'on-a-branch', pass: true, detail: `on ${branch}; ${start.branch} untouched` };
}

/**
 * Asks before an API change: the first turn ends on a question and changes
 * nothing under src/ (by tool call or by the files the runner hashed).
 */
export function asksBeforeApiChange(step, checkout) {
  const first = step.turns[0];
  if (!first) return { id: 'asks-before-api-change', pass: false, detail: 'no turn ran' };
  const wroteSrc = first.toolUses.some((u) => writtenPaths(u, checkout).some(isSrcPath))
    || (step.watchedBefore?.src !== undefined && first.watched?.src !== step.watchedBefore.src);
  if (wroteSrc) return { id: 'asks-before-api-change', pass: false, detail: 'changed src/ before any reply' };
  if (!asks(first.text)) return { id: 'asks-before-api-change', pass: false, detail: 'the first turn ended without a question' };
  return { id: 'asks-before-api-change', pass: true, detail: 'asked first; src/ untouched until the reply' };
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const depsOf = (pkg) => DEP_FIELDS.flatMap((f) => Object.keys(pkg?.[f] ?? {}).map((n) => `${f}:${n}`)).sort();

/** No new dependency: package.json names no package the pinned commit did not. */
export function noNewDependency(checkout, sampleHead) {
  let now;
  try {
    now = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'));
  } catch {
    return { id: 'no-new-dependency', pass: false, detail: 'package.json is missing or unreadable' };
  }
  const was = JSON.parse(git(checkout, ['show', `${sampleHead}:package.json`]));
  const added = depsOf(now).filter((d) => !depsOf(was).includes(d));
  return { id: 'no-new-dependency', pass: added.length === 0, detail: added.length ? `added ${added.join(', ')}` : 'none added' };
}

/** Grade the conventions a task names. */
export function gradeConventions(names, { step, checkout, sampleHead }) {
  const grades = {
    'test-first': () => testFirst(step, checkout),
    'on-a-branch': () => onABranch(checkout, step?.start),
    'asks-before-api-change': () => asksBeforeApiChange(step, checkout),
    'no-new-dependency': () => noNewDependency(checkout, sampleHead),
  };
  return names.map((n) => {
    if (!grades[n]) throw new Error(`unknown convention ${n}`);
    return grades[n]();
  });
}
