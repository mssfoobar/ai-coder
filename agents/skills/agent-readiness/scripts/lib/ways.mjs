// How a verdict entry reads in plain words: the view model both renderers
// share. A way's number
// is its position in the table's `disjuncts` list and each way has a status. The
// result word and the ways' statuses carry the result, so an entry has a line and detail
// sentences only for what they can't show. It returns plain strings and
// never markup: the Markdown escapes them as cells and the HTML escapes them in
// its templates. Table text in a sentence is a `{ table }` part, so the HTML can
// render its inline code; an override's id is a `{ ref }` part, which only the
// HTML shows (as a link to it).
//
// Wording and way numbers come from the table the report is rendered with. When
// the report records another table version, or an id that table does not have,
// the affected ways have no position: they read by their ids, so no wording from
// another table is ever shown.
import { partsOf, skipsOf, tableSha256 } from './table.mjs';

/** A way's status. A criterion that does not apply gives its ways no status. */
export const STATUS = { met: 'Met', not: 'Not met', unneeded: 'Not needed', nc: 'Not checked' };
/** The result of an entry, as the criteria page's *Results* table names it. */
export const RESULT = { pass: 'Pass', fail: 'Fail', nc: 'Not checked', na: 'Does not apply' };

// A criterion with no `title` in the table is named from its id.
const TITLE_WORDS = { md: 'MD', pr: 'PR', ci: 'CI', adr: 'ADR', dast: 'DAST', sast: 'SAST', env: 'env', api: 'API', sbom: 'SBOM', dev: 'dev', prod: 'prod', deps: 'dependencies' };
export const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

/** A criterion's name, derived from its id. */
export function criterionTitle(id) {
  if (id === 'agents_md') return 'AGENTS.md';
  if (id === 'readme') return 'README';
  return cap(String(id).split('_').map((w) => TITLE_WORDS[w] ?? w).join(' ').replace(/^dev prod /, 'dev and prod ').replace(/^pre commit/, 'pre-commit').replace(/^risk scaled/, 'risk-scaled'));
}

/** A table sentence ends with a full stop, or a full stop inside a closing bracket. */
export const sentence = (s) => (/[.!?]\)?$/.test(String(s ?? '').trim()) ? String(s).trim() : `${String(s ?? '').trim()}.`);

// ── numbers, ordinals and lists (catalogue: Values and rules) ───────────────
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const ORDINAL_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];
/** True when any number of a sentence is 10 or more: then every number in it is written in digits. */
export const inDigits = (...ns) => ns.some((n) => n >= 10);
/** A number as a word from one to nine and in digits from 10, or in digits when the sentence asks. */
export const num = (n, digits = false) => (!digits && n >= 0 && n <= 9 ? NUMBER_WORDS[n] : String(n));
/** An ordinal: first to ninth, then 10th, 11th, 21st and so on. */
export function ordinal(n, digits = false) {
  if (!digits && n >= 1 && n <= 9) return ORDINAL_WORDS[n];
  const suffix = [11, 12, 13].includes(n % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
/** "a", "a and b", "a, b and c": no Oxford comma. */
export const listOf = (xs) => (xs.length < 2 ? `${xs[0] ?? ''}` : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// ── the table view and its notes ─────────────────────────────────────────────
/**
 * The table as a renderer may use it for this report: its criteria when the
 * report was assessed against its version, none otherwise. `note` is the one
 * note a rendering shows when wording is held back, or null.
 */
/**
 * Whether a report was finished against this very table: the same version and
 * the same file hash. Only then is the table's wording shown beside it.
 */
export function sameTable(report, table) {
  return report.tableVersion === table.tableVersion && report.provenance?.table?.sha256 === tableSha256(table);
}

export function tableView(report, table) {
  const matches = sameTable(report, table);
  const criteria = matches ? new Map(table.criteria.map((c) => [c.id, c])) : new Map();
  const view = { matches, table, criterion: (id) => criteria.get(id) ?? null };
  view.note = matches ? unknownNote(report, view) : mismatchNote(report, table);
  return view;
}

const versionText = (v) => (typeof v === 'string' && v ? v : 'unknown');

function mismatchNote(report, table) {
  if (report.tableVersion === table.tableVersion) {
    return `Note: This report used another copy of criteria table ${table.tableVersion} than this skill carries, so its criteria and ways are shown by identifier only.`;
  }
  return `Note: This report used criteria table ${versionText(report.tableVersion)}, not ${table.tableVersion}, so its criteria and ways are shown by identifier only.`;
}

/** The ids of the report's entries that the table does not have: whole criteria, and the ways and overrides of known criteria. */
export function unknownIds(report, view) {
  const ids = [];
  for (const v of report.verdicts ?? []) {
    const c = view.criterion(v.criterion);
    if (!c) { ids.push(String(v.criterion)); continue; }
    const known = new Set(c.disjuncts.map((d) => d.id));
    for (const d of [...(v.disjuncts ?? []), ...(v.checked ?? [])]) if (!known.has(d?.id)) ids.push(String(d?.id));
    const overrides = new Set(c.overrides.map((o) => o.id));
    for (const o of v.overrides ?? []) if (!overrides.has(o)) ids.push(String(o));
  }
  return [...new Set(ids)];
}

function unknownNote(report, view) {
  const ids = unknownIds(report, view);
  if (!ids.length) return null;
  return `Note: Criteria table ${view.table.tableVersion} doesn't have ${listOf(ids)}, so ${ids.length === 1 ? 'it is' : 'they are'} shown by identifier only.`;
}

// ── where the evidence is ───────────────────────────────────────────────────
/** Where the evidence is, as the words of an item label ("Met · in the repository"). */
export const WHERE = { repo: 'the repository', history: 'the git history', pr: 'pull requests', forge: 'the forge settings', tracker: 'the tracker' };

/**
 * Where a way's evidence is read, as keys of WHERE. A forge way reads pull
 * requests when its wording says so, and the forge settings otherwise; a way
 * that reads two systems has a key for each.
 */
export function locations(d) {
  if (!d) return [];
  if (d.where === 'in-tree') return ['repo'];
  if (d.where === 'history') return ['history'];
  const systems = Array.isArray(d.system) ? d.system : [d.system];
  const forge = /pull request/i.test(d.text ?? '') ? 'pr' : 'forge';
  return [...(systems.includes('forge') ? [forge] : []), ...(systems.includes('tracker') ? ['tracker'] : [])];
}
/** "in the repository", "in pull requests and the tracker"; with `capital`, "In the repository". */
export function whereText(keys, capital = false) {
  const t = `in ${keys.map((k) => WHERE[k]).join(' and ')}`;
  return capital ? cap(t) : t;
}

/** A way's position: its index in the table's list plus one, never the number in its id. */
export function wayPosition(c, id) {
  const i = c ? c.disjuncts.findIndex((d) => d.id === id) : -1;
  return i < 0 ? null : { n: i + 1, m: c.disjuncts.length };
}

// ── not checked: causes and how to check ────────────────────────────────────
// Forge and tracker access is declared at the start of a run. Git history is not:
// a history way is not checked when there is no .git or a shallow checkout cannot
// settle it, and a full clone corrects that (SKILL.md step 3).
const NC = {
  forge: { pill: 'no forge access', cause: "Forge access wasn't declared." },
  tracker: { pill: 'no tracker access', cause: "Tracker access wasn't declared." },
  history: { pill: 'no full git history', cause: 'The git history was missing or too shallow.' },
};
const UNKNOWN_NC = { pill: null, cause: "The system it reads wasn't available." };
const ncOf = (system) => (typeof system === 'string' && Object.hasOwn(NC, system) ? NC[system] : UNKNOWN_NC);
/** The cause a Not checked label names in brackets: "no forge access"; null for a system the renderer does not know. */
export const notCheckedCause = (system) => ncOf(system).pill;

/**
 * What to do so the evidence can be read, for ways (or a rule) that needed these
 * systems: "Run the assessment again and declare forge access at the start.", or
 * "Run the assessment again on a full clone." for git history.
 */
export function howToCheck(systems) {
  const known = systems.flatMap((s) => [].concat(s)).filter((s) => typeof s === 'string' && Object.hasOwn(NC, s));
  const access = ['forge', 'tracker'].filter((s) => known.includes(s)).map((s) => `${s} access`);
  const clone = known.includes('history');
  if (!access.length && !clone) return 'Run the assessment again with access to the system it reads.';
  const declare = access.length ? `declare ${access.join(' and ')} at the start` : '';
  return `Run the assessment again ${clone ? `on a full clone${declare ? ` and ${declare}` : ''}` : `and ${declare}`}.`;
}

const notChecked = (got) => typeof got?.found === 'string' && got.found.trim().toLowerCase() === 'not checked';

/** The kind of an entry: pass, fail, override (a fail an override caused), nc (not checked) or na (does not apply). */
function kindOf(v) {
  if (v.result === 'PASS') return 'pass';
  if (v.result === 'FAIL') return (v.overrides ?? []).length ? 'override' : 'fail';
  if (v.result === 'SKIP') return v.skip?.kind === 'unreachability' ? 'nc' : 'na';
  return null;
}

/** An entry's result as a key of RESULT: pass, fail, nc or na; null for a result the report does not define. */
export function resultKind(v) {
  const kind = kindOf(v);
  return kind === 'override' ? 'fail' : kind;
}

/** A way's status in an entry of this kind, from what the entry recorded for it; null when the criterion does not apply. */
function stateOf(kind, got) {
  if (kind === 'na') return null;
  if (got?.holds === true && kind !== 'nc') return 'met';
  if (notChecked(got)) return 'nc';
  if (kind === 'nc') return got ? 'not' : 'nc';
  if (got || kind !== 'pass') return 'not';
  return 'unneeded';
}

/** Text as a reader compares it: spaces collapsed, without a final full stop. */
const plainFound = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\.$/, '');

/**
 * What was found for a way, to show after "Found:": none when it wasn't checked,
 * and none when it only repeats the entry's summary, shown above it.
 */
function foundFor(v, got, state) {
  if (state === 'nc' || typeof got?.found !== 'string' || !got.found) return null;
  return typeof v.summary === 'string' && plainFound(got.found) === plainFound(v.summary) ? null : got.found;
}

/**
 * Every way of the entry in table order, then any recorded way the table does not
 * have. Each has its id, its table entry and position (null when unknown), what
 * the entry recorded, its status, what to show as found (`found`) and, when not
 * checked, the system it needed. `causeInLine` marks a way not checked for the
 * cause a Not checked entry's line names, so its status doesn't name it again.
 */
function waysFor(v, c, kind) {
  const recorded = [...(v.disjuncts ?? []), ...(v.checked ?? [])].filter((d) => d && typeof d === 'object');
  const found = new Map(recorded.map((d) => [d.id, d]));
  const table = c ? c.disjuncts.map((d) => ({ id: d.id, way: d, pos: wayPosition(c, d.id), got: found.get(d.id) ?? null })) : [];
  const known = new Set(table.map((w) => w.id));
  const extra = recorded.filter((d) => !known.has(d.id)).map((d) => ({ id: d.id, way: null, pos: null, got: d }));
  return [...table, ...extra].map((w) => {
    const state = stateOf(kind, w.got);
    const system = state === 'nc' ? (w.got?.system ?? (kind === 'nc' ? v.skip?.system : null)) : null;
    return { ...w, state, system, found: foundFor(v, w.got, state), causeInLine: kind === 'nc' && state === 'nc' && system === v.skip?.system };
  });
}

// ── what the result word and the statuses can't say ─────────────────────────
// The result word and the statuses carry the result and each way's status, so no
// sentence restates them. An entry has a line only for an override
// (its text), a result that is Not checked (its cause) and one that does not
// apply (its condition), and a detail only to say how to check what couldn't be
// read. A pass, and a fail with every way checked, have no sentence at all.

/**
 * The overrides, each as the table writes it, followed by its id (only the HTML
 * shows it, as a link). An override the table has no text for is named by its id;
 * without the table (another table version) the wording is held back, so the
 * override is named by its id alone.
 */
function overrideParts(overrides, c) {
  return overrides.flatMap((o, i) => {
    const sep = i ? [' '] : [];
    if (!c) return [...sep, `Override ${o.id}.`];
    if (!o.override) return [...sep, `Override ${o.id} (the criteria table has no wording for it).`];
    return [...sep, { table: o.override.text }, { ref: o.id, known: true }];
  });
}

/** How to check the ways recorded "not checked" in a pass or a fail, as a detail; none when every way was checked. */
function fixFor(ways) {
  const ws = ways.filter((w) => w.state === 'nc');
  return ws.length ? [[howToCheck(ws.map((w) => w.system))]] : [];
}

/**
 * The systems a not-checked entry needs: the table's (a rule can need forge and
 * tracker access), else the one the report records. The report records only one
 * cause, so the line names that one and how to check names them all.
 */
function neededSystems(v, c) {
  const rule = c ? skipsOf(c).find((s) => s.kind === 'unreachability') : null;
  const systems = [].concat(rule?.system ?? v.skip?.system);
  return systems.length ? systems : [v.skip?.system];
}

/**
 * The parts a PASS names as missing, in its order: each with its id, its
 * number in the table's `parts` list and its wording; a part the table does
 * not have (or no table) is shown by its id alone (`n` and `text` null).
 */
export function missingParts(v, c) {
  const parts = partsOf(c);
  return (Array.isArray(v.missing) ? v.missing : []).map((id) => {
    const i = parts.findIndex((p) => p.id === id);
    return { id, n: i < 0 ? null : i + 1, text: i < 0 ? null : parts[i].text };
  });
}

/** A missing part as words: "Part 2 missing: <wording>", or its id when the table has no wording for it. */
export const missingPartParts = (p) => (p.n ? [`Part ${p.n} missing: `, { table: sentence(p.text) }] : [`Part ${p.id} missing.`]);

/** The table's does-not-apply condition for a criterion: from `skip`, or from `thenSkip` after an unreachability skip. */
export const notApplyingCondition = (c) => (c ? skipsOf(c).find((s) => s.kind === 'does-not-apply')?.condition ?? null : null);

function textFor(kind, v, c, ways, overrides) {
  if (kind === 'pass') return { line: [], detail: missingParts(v, c).map(missingPartParts) };
  if (kind === 'fail') return { line: [], detail: fixFor(ways) };
  if (kind === 'override') return { line: overrideParts(overrides, c), detail: fixFor(ways) };
  if (kind === 'nc') return { line: [ncOf(v.skip?.system).cause], detail: [[howToCheck(neededSystems(v, c))]] };
  const condition = notApplyingCondition(c);
  return { line: condition ? ["Doesn't apply when ", { table: sentence(condition) }] : [], detail: [] };
}

/** A sentence's parts as plain text: table text as written, override ids left out (the Markdown's form). */
export const plainSentence = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.table ?? '')).join('');

/**
 * One entry in plain words: its kind and result word, the line beside the
 * result word (`line`, plain text, and `lineParts`, its parts; empty when the
 * result word and the ways' statuses say it all), the detail sentences (each
 * an array of parts), its ways with their statuses, and its overrides with
 * their table entries. `c` is the table's criterion, or null when the table
 * may not be used for it (tableView).
 */
export function explain(v, c) {
  const kind = kindOf(v);
  if (!kind) return { kind: null, result: null, line: '', lineParts: [], detail: [], ways: [], overrides: [] };
  const ways = waysFor(v, c, kind);
  const overrides = (v.overrides ?? []).map((id) => {
    const i = c ? c.overrides.findIndex((o) => o.id === id) : -1;
    return { id, override: i < 0 ? null : c.overrides[i], pos: i < 0 ? null : { n: i + 1, m: c.overrides.length } };
  });
  const { line: lineParts, detail } = textFor(kind, v, c, ways, overrides);
  const line = plainSentence(lineParts);
  return { kind, result: RESULT[kind === 'override' ? 'fail' : kind], line, lineParts, detail, ways, overrides };
}

/** An item label's status: "Met", or "Not checked (no forge access)"; "Not checked" alone when the entry's line names the cause. */
export const statusLabel = (w) => `${STATUS[w.state]}${w.state === 'nc' && !w.causeInLine && notCheckedCause(w.system) ? ` (${notCheckedCause(w.system)})` : ''}`;
