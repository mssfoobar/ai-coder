// The words a rendering of a report shows that are not a verdict's explanation
// (that is ways.mjs): result names, rules, section sentences and the readers of
// the report's optional blocks. One copy for both renderers. This file imports
// nothing and uses no Node API. Every function returns plain strings or data;
// each renderer escapes what it prints.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── results ─────────────────────────────────────────────────────────────────

/** Half-up to one decimal place, from an exact fraction of BigInts. */
export function displayOf(num, den) {
  const tenths = (num * 2000n + den) / (2n * den);
  return `${tenths / 10n}.${tenths % 10n}%`;
}

// ── levels and the run ──────────────────────────────────────────────────────
/** How the level follows from the pass rate: the HTML's band rule, whose Results table says what each result does to the rate. */
export const LEVEL_RULE = 'The level is the overall pass rate in bands: 1 below 20%, 2 from 20%, 3 from 40%, 4 from 60%, 5 from 80%. A criterion scores the share of its entries that passed (one per assessed application for an application criterion).';
/** The Markdown's band rule, which has no Results table, so it also says which entries count. */
export const BAND_RULE = `${LEVEL_RULE.slice(0, -1)}; a does-not-apply skip is left out, and an entry the audit could not reach counts as not passing.`;

/**
 * How the assessed applications were chosen, in words: every application
 * with code, unless the developer named some.
 */
export function selectionText(report) {
  const labels = new Set(report.inventory.map((a) => a.selection));
  if (labels.has('developer-selected')) return 'named by the developer';
  return 'every application with code';
}

/** Which repository the report describes, in words. */
export function repositoryText(repository) {
  if (repository?.basis === 'remote') return `${repository.remote} (from its remote; ${repository.id})`;
  if (repository?.basis === 'root-commit') return `identified by its root commits (${repository.id}); it has no usable remote`;
  return 'unknown (no remote, and a shallow checkout or no commit)';
}

/** The run metadata, as `harness x, model y`, or "not recorded". */
export function runText(run) {
  const parts = ['harness', 'model'].filter((k) => typeof run?.[k] === 'string').map((k) => `${k} ${run[k]}`);
  return parts.length ? parts.join(', ') : 'not recorded';
}

// ── outcome signals ─────────────────────────────────────────────────────────
export const SIGNALS = Object.freeze(['agent_pr_clean_merge', 'revert_rate', 'ci_first_push_pass']);

/** The outcomes as a renderer reads them, or null when the report records none (one edited by hand). */
export function readOutcomes(report) {
  const o = report.outcomes;
  if (!isObj(o) || !isObj(o.signals)) return null;
  return { window: isObj(o.window) ? o.window : null, signals: o.signals, records: Array.isArray(o.records) ? o.records : null };
}

export const OUTCOMES_HEADING = 'Outcome signals (not scored)';
export const OUTCOMES_INTRO = 'Observations beside the level, computed from merged pull requests: no score, level, comparison or change uses them.';
export const SIGNAL_LABEL = Object.freeze({
  agent_pr_clean_merge: 'Agent-authored pull requests merged without a follow-up fix',
  revert_rate: 'Pull requests that are reverts',
  ci_first_push_pass: 'Pull requests whose first pushed commit passed its checks',
});
const EMPTY = Object.freeze({
  agent_pr_clean_merge: 'no agent-authored pull request in the window',
  revert_rate: 'no pull request in the window',
  ci_first_push_pass: 'no pull request in the window ran a check on its first pushed commit',
});
const count = (v) => (Number.isInteger(v) ? String(v) : '?');

/** One signal's value in words; every value read from the report is passed through `text` (redaction and escaping). */
export function signalText(key, s, text = String) {
  if (!isObj(s)) return 'not recorded';
  if (s.status === 'measured') return `${text(s.display)} (${count(s.numerator)} of ${count(s.denominator)})`;
  if (s.status === 'empty') return `empty: ${EMPTY[key]}`;
  if (s.status === 'not-checked') return `not checked (${text(s.system ?? 'forge')}: ${text(s.reason ?? 'no reason recorded')})`;
  return 'not recorded';
}

/** The window in words, or null when no records were read. */
export function windowText(w, text = String) {
  if (!isObj(w)) return null;
  const span = Number.isInteger(w.first) ? `#${w.first} to #${count(w.last)}` : 'none';
  return `Window: the ${count(w.size)} most recent pull requests merged before ${text(w.before)}: ${span}, ${count(w.count)} ${w.count === 1 ? 'record' : 'records'}.`;
}

/** The sentence both renderings show for a report that records no outcome signals. */
export const NO_OUTCOMES = 'This report records no outcome signals.';

// ── spot-check ──────────────────────────────────────────────────────────────
/** Why a report has no base, and the words both renderings use for it. */
export const NO_BASE = Object.freeze({
  'no-earlier-report': 'no earlier report on this table exists',
  'same-revision': 'every earlier report on this table is of the same revision',
});

/**
 * The spot-check as a renderer reads it: a list of entries and the two
 * application lists, each defaulting to empty, or null when the report records
 * none (one edited by hand).
 */
export function readSpotCheck(report) {
  const s = report.spotCheck;
  if (!isObj(s)) return null;
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    base: isObj(s.base) ? s.base : null,
    noBase: typeof s.noBase === 'string' ? s.noBase : null,
    entries: list(s.entries).filter(isObj),
    removedApplications: list(s.removedApplications),
    addedApplications: list(s.addedApplications),
  };
}

/** The sentence both renderings show when no spot-check could be made. */
export const noBaseText = (reason) => `No spot-check could be made: ${NO_BASE[reason] ?? 'no earlier report on this table exists'}.`;
/** The sentence the Markdown shows for a report that records no spot-check. */
export const NO_SPOT_CHECK = 'This report records no spot-check.';
/** The introduction to the list. */
export const SPOT_INTRO = 'Every entry whose change since the base report can raise a score, for a person to check against the evidence, and the applications present in only one of the two reports.';

// ── proposals ───────────────────────────────────────────────────────────────
/** A proposal's reach in words, or null when it records none a renderer can read. */
export function reachText(p) {
  const r = p?.reach;
  if (!isObj(r) || !Number.isInteger(r.entries)) return null;
  const a = r.applications;
  if (isObj(a) && Number.isInteger(a.moved) && Number.isInteger(a.failing)) return `${a.moved} of ${a.failing} failing applications`;
  return r.entries === 1 ? "the repository's entry" : `${r.entries} entries`;
}

/** The label both renderings put on a document proposal. */
export const DOCUMENT_LABEL = 'Document only';
