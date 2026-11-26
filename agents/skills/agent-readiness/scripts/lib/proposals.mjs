// Proposals (references/report-format.md, *Proposals*). An
// application-scope proposal lists in `moves` the applications it is expected to
// move, each a FAIL of its criterion; the helper computes its `reach` and the
// order of the proposals, never the assessor. `kind` is the assessor's
// declaration: validation checks only that it is one of the two values.
import { entryKey } from './score.mjs';

export { DOCUMENT_LABEL, reachText } from './report-text.mjs';

export const KINDS = Object.freeze(['practice', 'document']);
export const EFFORTS = Object.freeze(['small', 'medium', 'large']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── the count rule ──────────────────────────────────────────────────────────

const NUMBER_WORDS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']);
const UNITS = new Set(['app', 'apps', 'application', 'applications', 'service', 'services', 'module', 'modules', 'criterion', 'criteria']);
// A word is a whitespace-separated token without the punctuation around it; a
// hyphen or dot inside it stays, so "ten-odd" is one word.
const word = (token) => token.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}.]+$/u, '').toLowerCase();
const wordsOf = (text) => text.split(/\s+/).map(word).filter(Boolean);
const isUnit = (w) => UNITS.has(w.replace(/\.+$/, ''));

/** A run of digits and dots is a number when, trailing dots dropped, it holds no dot (`10`, not `1.22`). */
const isDigitNumber = (run) => /^[0-9]+$/.test(run.replace(/\.+$/, ''));

/**
 * Whether a summary states a count of applications, services, modules or
 * criteria: a number followed within two words by one of those words. A number
 * is a maximal run of digits and dots anywhere in the text (the second `9` in
 * `9/9`, the `12` in `10-12`), read from where the run ends, or a whole word
 * from one to twenty. A heuristic on the text: a count stated another way
 * ("ten-odd services") passes.
 */
export function statesCount(summary) {
  const text = String(summary);
  for (const m of text.matchAll(/[0-9.]+/g)) {
    if (isDigitNumber(m[0]) && wordsOf(text.slice(m.index + m[0].length)).slice(0, 2).some(isUnit)) return true;
  }
  const words = wordsOf(text);
  return words.some((w, i) => NUMBER_WORDS.has(w) && words.slice(i + 1, i + 3).some(isUnit));
}

// ── validation ──────────────────────────────────────────────────────────────

/** Errors in one proposal's `moves`, checked against the report's FAIL entries. */
function movesErrors(p, at, c, failed, errors) {
  if (c.scope === 'repo') {
    if (p.moves !== undefined) errors.push(`${at}.moves: ${c.id} is repository-scope, so the proposal moves the repository's entry and lists no applications`);
    else if (!failed.has(entryKey(c.id, null))) errors.push(`${at} names no FAIL in this report`);
    return;
  }
  if (!Array.isArray(p.moves) || p.moves.length === 0) {
    errors.push(`${at}.moves must list the applications the proposal is expected to move, each a FAIL of ${c.id} in this report`);
    return;
  }
  const seen = new Set();
  p.moves.forEach((app, j) => {
    if (typeof app !== 'string' || !failed.has(entryKey(c.id, app))) errors.push(`${at}.moves[${j}] is not an application whose ${c.id} verdict in this report is FAIL`);
    else if (seen.has(app)) errors.push(`${at}.moves[${j}] repeats an application`);
    seen.add(app);
  });
}

/**
 * A report's proposals: each names a FAIL, lists its `moves` (none
 * for a repository-scope criterion), carries no `app`, declares its `kind`, and
 * states no count in its summary. Errors name the index and the field, never a
 * value from the draft.
 */
export function proposalErrors(report, criteria) {
  const errors = [];
  const failed = new Set(report.verdicts.filter((v) => v.result === 'FAIL').map((v) => entryKey(v.criterion, v.app)));
  (report.proposals ?? []).forEach((p, i) => {
    const at = `proposals[${i}]`;
    if ('app' in p) errors.push(`${at}.app is not a proposal field: list the applications the proposal moves in moves`);
    if (!KINDS.includes(p.kind)) errors.push(`${at}.kind must be one of ${KINDS.join(', ')}`);
    if (typeof p.summary === 'string' && statesCount(p.summary)) errors.push(`${at}.summary states a count of applications, services, modules or criteria; leave it out, since the report shows the reach the helper computes`);
    const c = criteria.get(p.criterion);
    if (!c) errors.push(`${at} names no FAIL in this report`);
    else movesErrors(p, at, c, failed, errors);
  });
  return errors;
}

// ── reach and order ─────────────────────────────────────────────────────────

/**
 * A proposal's reach: the entries it moves (1 for a repository-scope criterion,
 * the length of `moves` otherwise) and, for an application-scope criterion, how
 * many applications it moves out of those failing that criterion.
 */
export function reachOf(p, c, verdicts) {
  if (!c || c.scope === 'repo') return { entries: 1, applications: null };
  const moved = Array.isArray(p.moves) ? p.moves.length : 0;
  const failing = verdicts.filter((v) => v.criterion === c.id && v.app != null && v.result === 'FAIL').length;
  return { entries: moved, applications: { moved, failing } };
}

/** Every object proposal with its computed reach, replacing any the draft carries. */
export function withReach(report, criteria) {
  if (!Array.isArray(report.proposals) || !Array.isArray(report.verdicts)) return report;
  report.proposals = report.proposals.map((p) => (isObj(p) ? { ...p, reach: reachOf(p, criteria.get(p.criterion), report.verdicts) } : p));
  return report;
}

const byteCompare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * Proposals in order of expected effect: the entries moved (most first), then
 * effort (small, medium, large), then table order and application. `kind` does
 * not affect the order. Stable for proposals equal on all of these.
 */
export function rankProposals(proposals, table) {
  const order = new Map(table.criteria.map((c, i) => [c.id, i]));
  const apps = (p) => (Array.isArray(p.moves) ? p.moves.join('\n') : '');
  return [...proposals].sort((a, b) => (b.reach.entries - a.reach.entries)
    || (EFFORTS.indexOf(a.effort) - EFFORTS.indexOf(b.effort))
    || ((order.get(a.criterion) ?? Infinity) - (order.get(b.criterion) ?? Infinity))
    || byteCompare(apps(a), apps(b)));
}
