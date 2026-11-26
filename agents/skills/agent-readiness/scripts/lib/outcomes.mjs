// Outcome signals (spec: Outcome signals, Outcome signal computation;
// evolve-agentic-readiness-criteria). Three observations with no verdict, read
// from the pull request records the assessor collects from a declared forge and
// computed here, never taken from counts the assessor states. Nothing scores,
// compares or lists a change in them.
//
// The window is the 50 most recent records merged before the assessed
// revision's committer date. Every term is defined on the record's fields
// alone (references/report-format.md, *Outcome signals*):
// agent-authored, names, revert, reverts and follow-up fix.
import { readFileSync } from 'node:fs';
import { redactNamedValue } from './redact.mjs';
import { displayOf, SIGNALS } from './report-text.mjs';

export { NO_OUTCOMES, OUTCOMES_HEADING, OUTCOMES_INTRO, readOutcomes, SIGNAL_LABEL, SIGNALS, signalText, windowText } from './report-text.mjs';

export const WINDOW_SIZE = 50;
/** Check conclusions that count as passing on a pull request's first pushed head commit. */
export const PASSING = Object.freeze(['success', 'neutral', 'skipped']);

/** Why a signal was not checked, and the words both renderings use for it. */
export const NOT_CHECKED = Object.freeze({
  'no-forge': 'no forge was declared',
  'not-collected': 'the pull request records were not collected',
  'no-revision': 'the assessed revision has no committer date to bound the window',
});

let accounts = null;
/** The skill's lists, lower-cased for case-insensitive comparison; read on first use, so a copy of the scripts without the file fails only when it computes signals. */
export function agentAccounts() {
  if (accounts) return accounts;
  const file = JSON.parse(readFileSync(new URL('../../references/coding-agent-accounts.json', import.meta.url), 'utf8'));
  accounts = Object.freeze({
    logins: Object.freeze(file.accounts.map((a) => a.login.toLowerCase())),
    trailers: Object.freeze(file.trailers.map((t) => t.email.toLowerCase())),
  });
  return accounts;
}

const lower = (s) => String(s ?? '').toLowerCase();
const ADDRESS = /<([^<>\s]+)>\s*$/;

/** The forge's repository URL as a pull request URL starts: no trailing slash or `.git`. */
const repoBase = (url) => (typeof url === 'string' && url ? url.trim().replace(/\/+$/, '').replace(/\.git$/i, '') : null);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A signal from its counts: `empty` when nothing is counted. */
function signal(numerator, denominator) {
  if (denominator === 0) return { status: 'empty' };
  return { status: 'measured', numerator, denominator, display: displayOf(BigInt(numerator), BigInt(denominator)) };
}

/** All three signals not checked, for one reason. */
export function notChecked(reason, system = 'forge') {
  return Object.fromEntries(SIGNALS.map((k) => [k, { status: 'not-checked', system, reason: NOT_CHECKED[reason] ?? reason }]));
}

/**
 * The signals for `records` (the assessor's pull request records), with the
 * window and the records kept. `before` is the assessed revision's committer
 * date (ISO-8601); `repositoryUrl` the declared forge instance; `accounts`
 * the lists to read (the skill's by default). Deterministic: the same records,
 * in any order, give the same result.
 */
export function outcomeSignals(records, { before, repositoryUrl = null, accounts: lists = agentAccounts() }) {
  const logins = new Set(lists.logins.map(lower));
  const trailers = new Set(lists.trailers.map(lower));
  const limit = Date.parse(before);
  const ordered = [...records]
    .filter((r) => Date.parse(r.mergedAt) < limit)
    .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
  const kept = ordered.slice(-WINDOW_SIZE);

  const onList = (r) => logins.has(lower(r.author.login));
  // A bot not on the list (a release sync, a dependency bot) carries other pull requests' commits: they are not read.
  const readsCommits = (r) => !r.author.bot || onList(r);
  const agentTrailer = (t) => lower(t.key) === 'co-authored-by' && trailers.has(lower(ADDRESS.exec(String(t.value ?? ''))?.[1]));
  const agentAuthored = (r) => onList(r) || (!r.author.bot && r.commits.some((c) => c.trailers.some(agentTrailer)));
  const own = (r) => r.commits.map((c) => lower(c.sha));
  // A stated SHA may be abbreviated: it names a commit whose full SHA starts with it.
  const namesCommit = (stated, shas) => shas.some((full) => full.startsWith(stated) || stated.startsWith(full));
  /** The SHAs its commits state they revert, its own commits' left out; none for a bot not on the list. */
  const revertShas = (r) => {
    if (!readsCommits(r)) return [];
    const mine = own(r);
    return r.commits.flatMap((c) => c.reverts.map(lower)).filter((s) => !namesCommit(s, mine));
  };
  const isRevert = (r) => r.title.startsWith('Revert ') || revertShas(r).length > 0;
  const base = repoBase(repositoryUrl);
  const names = (r, other) => {
    const text = `${r.title}\n${r.body}`;
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- a number and an escaped literal
    const token = new RegExp(`(?<![\\p{L}\\p{N}_#&])#${other.number}(?![\\p{N}])`, 'u');
    if (token.test(text)) return true;
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- a number and an escaped literal
    return base !== null && new RegExp(`${escapeRe(base)}/pull/${other.number}(?![\\p{N}])`, 'iu').test(text);
  };
  const reverts = (r, other) => {
    if (!isRevert(r)) return false;
    if (names(r, other)) return true;
    const theirs = [lower(other.mergeCommit), ...own(other)].filter(Boolean);
    return revertShas(r).some((s) => namesCommit(s, theirs));
  };
  const hasFollowUp = (i) => kept.slice(i + 1).some((f) => reverts(f, kept[i]) || (names(f, kept[i]) && f.type === 'fix'));

  const agents = kept.map((r, i) => ({ r, i })).filter(({ r }) => agentAuthored(r));
  const checked = kept.filter((r) => r.checks.length > 0);
  return {
    window: { before, size: WINDOW_SIZE, count: kept.length, first: kept[0]?.number ?? null, last: kept.at(-1)?.number ?? null },
    signals: {
      agent_pr_clean_merge: signal(agents.filter(({ i }) => !hasFollowUp(i)).length, agents.length),
      revert_rate: signal(kept.filter(isRevert).length, kept.length),
      ci_first_push_pass: signal(checked.filter((r) => r.checks.every((c) => PASSING.includes(lower(c)))).length, checked.length),
    },
    records: kept,
    agentAuthored: agents.map(({ r }) => r.number).sort((a, b) => a - b),
  };
}

// ── the report block ────────────────────────────────────────────────────────

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const SHA = /^[0-9a-fA-F]{7,64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
export const RECORD_KEYS = Object.freeze(['number', 'mergedAt', 'mergeCommit', 'title', 'body', 'type', 'author', 'commits', 'checks']);

/** Errors in one commit of a record; named by index, never quoting a value. */
function commitErrors(c, at) {
  if (!isObj(c)) return [`${at} must be an object`];
  const errors = [];
  if (!isStr(c.sha) || !SHA.test(c.sha)) errors.push(`${at}.sha must be a commit SHA`);
  if (!Array.isArray(c.trailers)) errors.push(`${at}.trailers must be a list of {key, value}`);
  else c.trailers.forEach((t, k) => { if (!isObj(t) || !isStr(t.key) || !isStr(t.value)) errors.push(`${at}.trailers[${k}] must be {key, value} with string values`); });
  if (!Array.isArray(c.reverts) || !c.reverts.every((s) => isStr(s) && SHA.test(s))) errors.push(`${at}.reverts must list the commit SHAs its message states in "This reverts commit" lines (empty when none)`);
  return errors;
}

/** Errors in a record's scalar fields. */
function recordFieldErrors(r, at) {
  const errors = [];
  if (!Number.isInteger(r.number) || r.number < 1) errors.push(`${at}.number must be a positive integer`);
  if (!isStr(r.mergedAt) || !ISO.test(r.mergedAt)) errors.push(`${at}.mergedAt must be an ISO-8601 UTC time`);
  if (r.mergeCommit !== null && !(isStr(r.mergeCommit) && SHA.test(r.mergeCommit))) errors.push(`${at}.mergeCommit must be a commit SHA or null`);
  for (const k of ['title', 'body']) if (!isStr(r[k])) errors.push(`${at}.${k} must be a string`);
  if (r.type !== null && !isStr(r.type)) errors.push(`${at}.type must be the Conventional Commits type, or null`);
  return errors;
}

const isAuthor = (a) => isObj(a) && isStr(a.login) && a.login !== '' && typeof a.bot === 'boolean';

/** Errors in one pull request record; named by index, never quoting a value. */
function recordErrors(r, at) {
  if (!isObj(r)) return [`${at} must be an object`];
  const errors = recordFieldErrors(r, at);
  if (!isAuthor(r.author)) errors.push(`${at}.author must be {login, bot}`);
  if (!Array.isArray(r.commits)) errors.push(`${at}.commits must be a list`);
  else r.commits.forEach((c, j) => errors.push(...commitErrors(c, `${at}.commits[${j}]`)));
  if (!Array.isArray(r.checks) || !r.checks.every(isStr)) errors.push(`${at}.checks must list the conclusions of the checks on the first pushed head commit (empty when none ran)`);
  return errors;
}

/**
 * Shape errors in a report's or a draft's `outcomes`: none when it is absent
 * (a report edited by hand). `records` is null (not collected) or a list of
 * records, and only with a declared forge; `signals`, when present, holds
 * exactly the three; `reason` is text.
 */
export function outcomesShapeErrors(report) {
  if (!('outcomes' in report)) return [];
  const o = report.outcomes;
  if (!isObj(o)) return ['outcomes must be an object'];
  const errors = [];
  if ('signals' in o && !(isObj(o.signals) && Object.keys(o.signals).length === SIGNALS.length && SIGNALS.every((k) => isObj(o.signals[k])))) {
    errors.push(`outcomes.signals must hold exactly ${SIGNALS.slice(0, -1).join(', ')} and ${SIGNALS.at(-1)}, each an object`);
  }
  if ('reason' in o && !isStr(o.reason)) errors.push('outcomes.reason must be text');
  const records = o.records ?? null;
  if (records === null) return errors;
  if (!Array.isArray(records)) return [...errors, 'outcomes.records must be a list of pull request records, or null when none were collected'];
  const forge = Array.isArray(report.audit?.hosted) && report.audit.hosted.some((h) => h?.kind === 'forge');
  if (!forge) errors.push('outcomes.records: no forge was declared, so the draft carries no pull request records');
  const seen = new Set();
  records.forEach((r, i) => {
    errors.push(...recordErrors(r, `outcomes.records[${i}]`));
    if (isObj(r) && Number.isInteger(r.number)) {
      if (seen.has(r.number)) errors.push(`outcomes.records[${i}] repeats a pull request number`);
      seen.add(r.number);
    }
  });
  return errors;
}

/** The skeleton's block: every signal not checked, no records collected. */
export function draftOutcomes(audit) {
  const forge = (audit.hosted ?? []).some((h) => h.kind === 'forge');
  return { window: null, signals: notChecked(forge ? 'not-collected' : 'no-forge'), records: null };
}

const recordOf = (r) => ({
  number: r.number,
  mergedAt: r.mergedAt,
  mergeCommit: r.mergeCommit,
  title: r.title,
  body: r.body,
  type: r.type,
  author: { login: r.author.login, bot: r.author.bot },
  commits: r.commits.map((c) => ({ sha: c.sha, trailers: c.trailers.map((t) => ({ key: t.key, value: redactNamedValue(t.key, t.value) })), reverts: [...c.reverts] })),
  checks: [...r.checks],
});

/**
 * The finished `outcomes` of a shape-checked report: computed from its records,
 * replacing any window or signals the draft states. `committedAt` is the
 * checkout's committer date at the assessed revision (gitTree).
 */
export function outcomesFor(report, committedAt) {
  const forge = report.audit.hosted.find((h) => h.kind === 'forge');
  const draft = isObj(report.outcomes) ? report.outcomes : {};
  if (!forge) return { window: null, signals: notChecked('no-forge'), records: null };
  if (!Array.isArray(draft.records)) {
    const reason = isStr(draft.reason) && draft.reason.trim() ? draft.reason : 'not-collected';
    return { window: null, signals: notChecked(reason), records: null };
  }
  if (!committedAt) return { window: null, signals: notChecked('no-revision', 'history'), records: null };
  const { window, signals, records } = outcomeSignals(draft.records.map(recordOf), { before: committedAt, repositoryUrl: forge.instance });
  return { window, signals, records };
}
