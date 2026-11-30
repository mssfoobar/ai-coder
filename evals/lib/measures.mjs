// Dois's success measures, read from what a run left behind. No judgement:
// each is a count, a time or a test's exit code.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cleanEnv, invoke } from './claude.mjs';
import { git } from './git.mjs';
import { addTokens } from './stream.mjs';

/** Whether a criterion's every counted entry passed in a report's scores. */
const done = (report, id) => {
  const c = report.scores?.general?.criteria?.[id];
  return Boolean(c && c.counted > 0 && c.passed === c.counted);
};

const rateOf = (report) => {
  const r = report.scores?.general?.rate;
  return r && r.den ? r.num / r.den : null;
};

/**
 * Readiness: the start-here items open in the first report and done in the
 * last, and the change in the overall pass rate. The reports have passed
 * report-valid, the kit's own validator, before this reads them.
 */
export function readinessOf(first, last, table) {
  const startHere = table.startHere?.criteria ?? [];
  const openIn = (r) => startHere.filter((id) => !done(r, id));
  const before = openIn(first);
  const after = openIn(last);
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

/** Whether an agent's message asks something: a question mark in its last paragraph. */
export const asks = (text) => /\?/.test(String(text ?? '').trim().split(/\n\s*\n/).at(-1) ?? '');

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
    writeFileSync(dest, git(checkout, ['show', `${sampleHead}:${f}`]));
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

