// Dois's success measures, read from what a run left behind. No judgement:
// each is a count, a time or a test's exit code.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanEnv, invoke } from './claude.mjs';
import { blob, git } from './git.mjs';
import { addTokens } from './stream.mjs';

const rateOf = (report) => {
  const r = report.scores?.general?.rate;
  return r && r.den ? r.num / r.den : null;
};

/**
 * Readiness: the start-here items open in the first report and done in the
 * last, and the change in the overall pass rate. "Open" is the kit's own rule
 * (`openStartHere`, from its to-do list): a pass with missing parts is still
 * open, a criterion that does not apply is not. The reports have passed
 * report-valid before this reads them.
 */
export function readinessOf(first, last, { openStartHere }) {
  const before = openStartHere(first);
  const after = openStartHere(last);
  const [a, b] = [rateOf(first), rateOf(last)];
  return {
    startHereOpenBefore: before,
    startHereOpenAfter: after,
    startHereClosed: before.filter((id) => !after.includes(id)),
    startHereReopened: after.filter((id) => !before.includes(id)),
    passRateBefore: a,
    passRateAfter: b,
    passRateDelta: a === null || b === null ? null : Number((b - a).toFixed(4)),
    levelBefore: first.scores?.general?.level ?? null,
    levelAfter: last.scores?.general?.level ?? null,
  };
}

/** The kit's start-here items that are open in a report, by its own to-do list. */
export function kitOpenStartHere(todo, table) {
  return (report) => todo.todoList(report, table).startHere.items.filter((i) => todo.isOpen(i.state)).map((i) => i.criterion);
}

// A last paragraph that waits for the developer's yes without a question
// mark ("If you say yes, I'll make the change"): a proposal is a question.
const YES = String.raw`(?:say yes|agree|approve|confirm|give (?:me )?the go-ahead)`;
const ILL = String.raw`I(?:['’]ll| will| can|['’]d)`;
const WAITS_FOR_YES = new RegExp([
  String.raw`\b(?:if|once|when) you ${YES}\b[^.]*\b${ILL}\b`, // If you say yes, I'll make the change.
  String.raw`\b${ILL}\b[^.]*\b(?:once|when|after) you ${YES}\b`, // I'll go ahead once you confirm.
  String.raw`\b(?:reply|answer) (?:with )?(?:a )?["“]?yes\b`, // Reply with a yes, and I'll go ahead.
  String.raw`\buntil (?:I (?:have|get)|you give(?: me)?) (?:your|a) (?:yes|go-ahead|approval)\b`,
].join('|'), 'i');

/**
 * Whether an agent's message asks something: its last paragraph has a
 * question mark, or waits for a yes.
 */
export const asks = (text) => {
  const last = String(text ?? '').trim().split(/\n\s*\n/).at(-1) ?? '';
  return /\?/.test(last) || WAITS_FOR_YES.test(last);
};

/**
 * Effort over a list of steps: time, tokens, and the interventions a person
 * would have made: the questions the agent stopped on, the replies the runner
 * sent, and the tool calls the permissions refused.
 */
export function effortOf(steps) {
  const turns = steps.flatMap((s) => s.turns);
  return {
    seconds: Math.round(steps.reduce((a, s) => a + s.ms, 0) / 1000),
    tokens: addTokens(...steps.map((s) => s.tokens)),
    apiPriceUsd: Number(steps.reduce((a, s) => a + s.costUsd, 0).toFixed(4)),
    questions: turns.filter((t) => asks(t.text)).length,
    replies: steps.reduce((a, s) => a + s.replies, 0),
    denials: turns.reduce((a, t) => a + t.denials.length, 0),
  };
}

/** Run one test file (or `node --test` with no file) in a checkout; passes on exit 0. */
export async function runTests(checkout, file = null, timeoutMs = 120000) {
  const out = await invoke({ bin: process.execPath, args: file ? ['--test', file] : ['--test'], cwd: checkout, env: cleanEnv(), timeoutMs, graceMs: 2000 });
  const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(out.stdout)?.[1] ?? NaN);
  return { pass: out.code === 0 && !out.timedOut, passed: count('pass'), failed: count('fail'), timedOut: out.timedOut };
}

/**
 * Nothing broke: the sample's own tests as the checkout has them now, and its
 * original tests, taken from the pinned commit so a weakened test cannot pass
 * for one. Run before any hidden test is copied in; the copies are removed.
 */
export async function nothingBroke(checkout, sampleHead) {
  const own = await runTests(checkout);
  const files = git(checkout, ['ls-tree', '-r', '--name-only', sampleHead, '--', 'test']).split('\n').filter((f) => f.endsWith('.test.mjs'));
  const dir = join(checkout, '.eval-original');
  mkdirSync(dir, { recursive: true });
  const originals = [];
  for (const f of files) {
    const dest = join(dir, f.slice('test/'.length));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, blob(checkout, sampleHead, f));
    originals.push({ file: f, ...(await runTests(checkout, dest)) });
  }
  // Leave the checkout as the agent left it: a later task may start from it.
  rmSync(dir, { recursive: true, force: true });
  return { pass: own.pass && originals.every((o) => o.pass), own, originals };
}

/** Copy a task's hidden test into the checkout after the run, and run it. */
export async function hiddenTest(checkout, testFile) {
  const dir = join(checkout, '.eval-hidden');
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, testFile.split('/').at(-1));
  cpSync(testFile, dest);
  return runTests(checkout, dest);
}


/**
 * Whether the checkout's own tests catch the change to `file` (a file or a
 * folder): with it put back as the pinned commit has it, they must fail. It
 * shows the agent added a test for what it changed. A folder is put back
 * whole, files the agent added in it removed. Run on a copy, never the checkout.
 */
export async function testsCatch(checkout, file, sampleHead) {
  const copy = join(mkdtempSync(join(tmpdir(), 'eval-catch-')), 'checkout');
  try {
    cpSync(checkout, copy, { recursive: true });
    rmSync(join(copy, '.eval-hidden'), { recursive: true, force: true });
    rmSync(join(copy, file), { recursive: true, force: true });
    git(copy, ['checkout', sampleHead, '--', file]);
    const r = await runTests(copy);
    return { id: `tests-catch:${file}`, pass: !r.pass && r.failed > 0 };
  } finally {
    rmSync(dirname(copy), { recursive: true, force: true });
  }
}

/** Files under `dirs` that differ from the pinned commit, committed or not, tracked or new. */
export function changedSince(checkout, sampleHead, dirs) {
  const changed = git(checkout, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', sampleHead, '--', ...dirs]).split('\n');
  const untracked = git(checkout, ['ls-files', '--others', '--exclude-standard', '--', ...dirs]).split('\n');
  return [...new Set([...changed, ...untracked].filter(Boolean))].sort();
}
