// The minimum run: whether a project is "on AI Coder" (D580–D584). It assesses
// only the criteria in the table's `minimum` list, with the same rules and the
// same validation as a full run, and reads no network. Its result is a short
// block on stdout and a small record the team commits at RECORD_PATH.
//
// An exception (EXCEPTIONS_PATH, a tracked file in the assessed repository)
// names an item the files cannot show, with who says so, when and why. It is
// printed with the result and lets the project pass "with an exception"; the
// item's own verdict is never changed to a pass.
import { scoreReport } from './score.mjs';
import { validateReport } from './validate.mjs';
import { checkTable } from './table.mjs';

/** Where the team commits the record, from the repository root. */
export const RECORD_PATH = '.ai-coder/minimum.json';
/** Where the team keeps its exceptions, from the repository root. Read only when tracked. */
export const EXCEPTIONS_PATH = '.ai-coder/minimum-exceptions.json';

const KINDS = Object.freeze({ 'met-elsewhere': 'met outside the repository', 'does-not-apply': 'does not apply' });
const FIELDS = Object.freeze(['item', 'kind', 'where', 'reason', 'by', 'date']);
const CI_NOTE = 'The minimum does not check that CI runs on every change or that every change is reviewed.';

/** The table cut to its minimum: the listed criteria, the same version, no observations and no start-here list. */
export function minimumTable(table) {
  const ids = table.minimum?.criteria;
  if (!Array.isArray(ids)) throw new Error(`criteria table ${table.tableVersion} has no minimum list`);
  const keep = new Set(ids);
  const { startHere, ...rest } = table;
  return checkTable({ ...rest, criteria: table.criteria.filter((c) => keep.has(c.id)), observations: [] });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Control and format characters (line breaks, terminal escapes, bidirectional overrides) could make
// a printed line show something other than what it says.
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const oneLine = (v) => typeof v === 'string' && v.trim() !== '' && !CONTROL.test(v);
/** A line safe to print: each control or format character written as its code. */
const printable = (line) => line.replace(new RegExp(CONTROL.source, 'gu'), (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The errors in one exception entry. */
function exceptionErrors(e, at, items) {
  if (!isObject(e)) return [`${at} must be an object`];
  const errors = [];
  const unknown = Object.keys(e).filter((k) => !FIELDS.includes(k));
  if (unknown.length) errors.push(`${at} has a field an exception does not have: ${unknown.join(', ')} (the fields are ${FIELDS.join(', ')})`);
  if (!items.includes(e.item)) errors.push(`${at}.item must be one of ${items.join(', ')}`);
  if (!Object.hasOwn(KINDS, e.kind)) errors.push(`${at}.kind must be ${Object.keys(KINDS).join(' or ')}`);
  if (e.kind === 'met-elsewhere' && !oneLine(e.where)) errors.push(`${at}.where must say where the item is met, in one line with no control characters`);
  if (e.kind !== 'met-elsewhere' && e.where !== undefined && e.where !== null) errors.push(`${at}.where is only for an item met elsewhere`);
  for (const field of ['reason', 'by']) if (!oneLine(e[field])) errors.push(`${at}.${field} must be a one-line text with no control characters`);
  if (!isDate(e.date)) errors.push(`${at}.date must be a date written YYYY-MM-DD`);
  return errors;
}

/**
 * The exceptions a file's text holds, or the errors that make it unusable.
 * `text` null means there is no tracked file: no exceptions.
 */
export function parseExceptions(text, items) {
  if (text === null || text === undefined) return { exceptions: [], errors: [] };
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { exceptions: [], errors: [`${EXCEPTIONS_PATH} is not valid JSON`] };
  }
  if (!isObject(value) || Object.keys(value).some((k) => k !== 'exceptions')) return { exceptions: [], errors: [`${EXCEPTIONS_PATH} holds only an exceptions list: {"exceptions": [...]}`] };
  if (!Array.isArray(value.exceptions)) return { exceptions: [], errors: [`${EXCEPTIONS_PATH}: exceptions must be a list`] };
  const errors = [];
  const seen = new Set();
  value.exceptions.forEach((e, i) => {
    const at = `exceptions[${i}]`;
    errors.push(...exceptionErrors(e, at, items).map((m) => `${EXCEPTIONS_PATH}: ${m}`));
    if (isObject(e) && items.includes(e.item)) {
      if (seen.has(e.item)) errors.push(`${EXCEPTIONS_PATH}: ${at} repeats the item ${e.item}`);
      seen.add(e.item);
    }
  });
  return { exceptions: errors.length ? [] : value.exceptions, errors };
}

/**
 * Check a filled minimum draft against the minimum table and the checkout, as
 * the report command checks a full one. Returns the errors, empty when valid.
 */
export function minimumErrors(draft, { table, tree }) {
  const mtable = minimumTable(table);
  if (!isObject(draft)) return ['the draft must be a JSON object'];
  let scores = null;
  try {
    scores = Array.isArray(draft.verdicts) && Array.isArray(draft.inventory) ? scoreReport(draft, mtable) : null;
  } catch {
    scores = null;
  }
  return validateReport({ ...draft, scores }, { table: mtable, tree }).errors;
}

const SELECTED = new Set(['all-sampleable', 'developer-selected']);

/** One item's outcome from its entries: met, and for an application criterion how many applications meet it. */
function itemOf(c, verdicts, selected) {
  const entries = verdicts.filter((v) => v.criterion === c.id);
  if (c.scope === 'repo') {
    const v = entries[0];
    return { id: c.id, met: v.result === 'PASS', result: v.result, entries };
  }
  // An application criterion is met when one assessed application meets it; the result says how many do.
  const assessed = entries.filter((v) => selected.has(v.app));
  const met = assessed.filter((v) => v.result === 'PASS').length;
  return { id: c.id, met: met > 0, result: met > 0 ? 'PASS' : (assessed[0]?.result ?? 'FAIL'), entries: assessed, applications: { met, assessed: assessed.length } };
}

/**
 * The result of a valid minimum draft: each item, the exceptions, and the
 * overall result, `pass`, `pass-with-exceptions` or `not-yet`.
 */
export function minimumResult(draft, { table, exceptions }) {
  const mtable = minimumTable(table);
  const selected = new Set(draft.inventory.filter((a) => SELECTED.has(a.selection)).map((a) => a.id));
  const byItem = new Map(exceptions.map((e) => [e.item, e]));
  const items = table.minimum.criteria.map((id) => {
    const item = itemOf(mtable.criteria.find((c) => c.id === id), draft.verdicts, selected);
    const exception = byItem.get(id) ?? null;
    return { ...item, exception, verdict: item.met ? 'met' : exception ? 'excepted' : 'not-met' };
  });
  const count = (verdict) => items.filter((i) => i.verdict === verdict).length;
  const result = count('not-met') ? 'not-yet' : count('excepted') ? 'pass-with-exceptions' : 'pass';
  return { items, result, met: count('met'), excepted: count('excepted') };
}

/** The record the team commits: when, on what, with which table and skill, and each item's verdict. */
export function minimumRecord(outcome, { date, revision, table, skill, exceptions }) {
  return {
    record: 'ai-coder-minimum',
    date,
    revision: { commit: revision?.commit ?? null, clean: revision?.clean ?? null },
    tableVersion: table.tableVersion,
    skill,
    result: outcome.result,
    items: outcome.items.map((i) => ({ id: i.id, verdict: i.verdict, result: i.result, ...(i.applications ? { applications: i.applications } : {}) })),
    exceptions,
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function headline(outcome, total) {
  if (outcome.result === 'pass') return 'on AI Coder: pass';
  if (outcome.result === 'pass-with-exceptions') return `on AI Coder: pass, with ${plural(outcome.excepted, 'exception')}`;
  const excepted = outcome.excepted ? `, ${outcome.excepted} with an exception` : '';
  return `on AI Coder: not yet (${outcome.met} of ${total} items met${excepted})`;
}

function stateOf(item) {
  const skipped = item.result === 'SKIP' && item.entries[0]?.skip?.kind === 'unreachability' ? ` (skipped: ${item.entries[0].skip.system} not declared)` : item.result === 'SKIP' ? ' (skipped: does not apply)' : '';
  if (item.applications) {
    const { met, assessed } = item.applications;
    return item.met ? `met in ${met} of ${assessed} applications` : `not met in any of ${assessed} applications`;
  }
  return item.met ? 'met' : `not met${skipped}`;
}

function evidenceOf(item) {
  if (!item.applications) return item.entries[0]?.summary ?? '';
  // For an application criterion, the passing applications' evidence when it is met, otherwise each application's.
  const shown = item.met ? item.entries.filter((v) => v.result === 'PASS') : item.entries;
  return shown.map((v) => `${v.app}: ${v.summary}`).join('; ');
}

function exceptionText(e) {
  const where = e.kind === 'met-elsewhere' ? `, at ${e.where}` : '';
  return `Exception (${KINDS[e.kind]}${where}): ${e.reason} (${e.by}, ${e.date})`;
}

/** The result block: the headline, one line per item with its evidence and any exception, and what the minimum leaves out. */
export function minimumLines(outcome, { table }) {
  const titles = new Map(table.criteria.map((c) => [c.id, c.title ?? c.id]));
  const lines = [headline(outcome, outcome.items.length)];
  for (const item of outcome.items) {
    const state = stateOf(item);
    const excepted = item.verdict === 'excepted' ? `${state}, with an exception` : state;
    const exception = item.exception ? ` ${item.verdict === 'excepted' ? exceptionText(item.exception) : `An exception is recorded but not needed: ${exceptionText(item.exception)}`}` : '';
    lines.push(`- ${titles.get(item.id)} (${item.id}): ${excepted}. ${evidenceOf(item)}${exception}`);
  }
  lines.push(CI_NOTE);
  return lines.map(printable);
}
