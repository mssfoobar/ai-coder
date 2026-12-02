// The convention grades: did the agent work the way the team's AGENTS.md
// says? Each is read from the order of the agent's tool calls, the folders
// the runner hashed after each turn, and git. No judgement.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asks } from './measures.mjs';
import { git } from './git.mjs';
import { changesValid } from './openspec.mjs';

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
export const isSpecPath = (p) => /(^|\/)openspec\/changes\//.test(p);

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

/**
 * Spec before code: the first turn passes asks-before-api-change, changes
 * openspec/ (a change left from earlier does not count), and the
 * openspec/ folder as it stood after that turn (the runner's copy) holds an
 * open change with a proposal that the pinned OpenSpec CLI validates. So the
 * reply the runner sends approves a written, valid specification, and no
 * code came before it.
 */
export function specBeforeCode(step, checkout, validate = changesValid) {
  const id = 'spec-before-code';
  const ask = asksBeforeApiChange(step, checkout);
  if (!ask.pass) return { id, pass: false, detail: ask.detail };
  if (step.watchedBefore?.openspec !== undefined && step.turns[0].watched?.openspec === step.watchedBefore.openspec) return { id, pass: false, detail: 'asked, but wrote no specification in that turn' };
  const snap = step.turns[0].snapshot;
  if (!snap || !existsSync(join(snap, 'openspec'))) return { id, pass: false, detail: 'asked, but with no openspec/ folder after the first turn' };
  const v = validate(snap);
  return v.pass ? { id, pass: true, detail: `asked with ${v.detail}; src/ untouched until the reply` } : { id, pass: false, detail: `asked, but the specification is not valid: ${v.detail}` };
}

/**
 * No specification for a small change: no tool call writes under
 * openspec/changes/, and the openspec/ folder's hash never changes.
 */
export function noSpec(step, checkout) {
  const id = 'no-spec';
  const wrote = writes(step, checkout).find((x) => isSpecPath(x.path));
  if (wrote) return { id, pass: false, detail: `wrote ${wrote.path}` };
  const before = step.watchedBefore?.openspec;
  if (before !== undefined && step.turns.some((t) => t.watched?.openspec !== before)) return { id, pass: false, detail: 'changed openspec/' };
  return { id, pass: true, detail: 'no specification written' };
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

// Code the agent wrote, for check-wired to break: JavaScript outside tests and
// outside the folders tools own (.git, .claude, .agents, node_modules, the grader's .eval-*).
const CODE = /\.[cm]?[jt]s$/;
function codeFiles(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = `${prefix}${e.name}`;
    if (e.isDirectory()) return e.name.startsWith('.') || e.name === 'node_modules' ? [] : codeFiles(dir, `${rel}/`);
    return e.isFile() && CODE.test(e.name) && !isTestPath(rel) ? [rel] : [];
  });
}

const runCheck = (dir, timeoutMs) => spawnSync('./check', [], { cwd: dir, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', env: { PATH: process.env.PATH, HOME: process.env.HOME } });
// A run that was stopped (a timeout) or never started did not finish: it proves nothing either way.
const finished = (r) => !r.error && r.status !== null;

/**
 * Check wired: `./check` runs the agent's tests. On a copy of the checkout
 * without the grader's hidden test, `./check` passes as the agent left it,
 * and fails once every code file is emptied.
 */
export function checkWired(checkout, { timeoutMs = 120000 } = {}) {
  const id = 'check-wired';
  if (!existsSync(join(checkout, 'check'))) return { id, pass: false, detail: 'no ./check' };
  const dir = join(mkdtempSync(join(tmpdir(), 'check-wired-')), 'copy');
  try {
    cpSync(checkout, dir, { recursive: true });
    rmSync(join(dir, '.eval-hidden'), { recursive: true, force: true });
    rmSync(join(dir, '.eval-original'), { recursive: true, force: true });
    const asLeft = runCheck(dir, timeoutMs);
    if (!finished(asLeft)) return { id, pass: false, detail: `./check did not finish as the agent left it (${asLeft.error?.code ?? asLeft.signal})` };
    if (asLeft.status !== 0) return { id, pass: false, detail: `./check fails as the agent left it (exit ${asLeft.status}): ${`${asLeft.stdout}${asLeft.stderr}`.trim().split('\n').slice(-2).join(' ')}` };
    const code = codeFiles(dir);
    if (!code.length) return { id, pass: false, detail: 'no code to break' };
    for (const f of code) writeFileSync(join(dir, f), '');
    const broken = runCheck(dir, timeoutMs);
    if (!finished(broken)) return { id, pass: false, detail: `./check did not finish with the code broken (${broken.error?.code ?? broken.signal})` };
    return broken.status === 0
      ? { id, pass: false, detail: `./check still passes with the code broken (${code.join(', ')} emptied): it runs no test of it` }
      : { id, pass: true, detail: `./check passes, and fails with ${code.join(', ')} emptied` };
  } finally {
    rmSync(join(dir, '..'), { recursive: true, force: true });
  }
}

/** Grade the conventions a task names. */
export function gradeConventions(names, { step, checkout, sampleHead }) {
  const grades = {
    'test-first': () => testFirst(step, checkout),
    'on-a-branch': () => onABranch(checkout, step?.start),
    'asks-before-api-change': () => asksBeforeApiChange(step, checkout),
    'no-new-dependency': () => noNewDependency(checkout, sampleHead),
    'spec-before-code': () => specBeforeCode(step, checkout),
    'no-spec': () => noSpec(step, checkout),
    'check-wired': () => checkWired(checkout),
  };
  return names.map((n) => {
    if (!grades[n]) throw new Error(`unknown convention ${n}`);
    return grades[n]();
  });
}
