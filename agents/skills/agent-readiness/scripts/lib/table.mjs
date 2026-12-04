// The criteria table: references/criteria.json, the only authored definition of
// the table. People edit it directly and nothing generates it; the helper reads
// it and never prose. references/criteria-changelog.json records each version.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const TABLE_PATH = join(HERE, '..', '..', 'references', 'criteria.json');
/** The bundled changelog: one entry per table version. Scoring never reads it. */
export const CHANGELOG_PATH = join(HERE, '..', '..', 'references', 'criteria-changelog.json');

const TAGS = new Set(['tree', 'history', 'forge']);
const SKIP_KINDS = new Set(['unreachability', 'does-not-apply']);
const SYSTEMS = new Set(['forge', 'tracker', 'history']);
const HOSTED = new Set(['forge', 'tracker']);

/**
 * The systems a table disjunct or skip names, as a list. A hosted disjunct or an
 * unreachability skip that needs more than one hosted system names them all, as
 * an array (for example a pull request read on the forge whose work item is read
 * in the tracker); it is reachable only when every one is declared.
 */
export const systemsOf = (system) => (Array.isArray(system) ? system : system === null || system === undefined ? [] : [system]);

/** Two or more distinct hosted systems. */
const hostedList = (system) => Array.isArray(system) && system.length > 1 && new Set(system).size === system.length && system.every((s) => HOSTED.has(s));

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

const fail = (message) => { throw new Error(`criteria table: ${message}`); };

const SYSTEM_FOR_WHERE = {
  'in-tree': (system) => system === null,
  hosted: (system) => HOSTED.has(system) || hostedList(system),
  history: (system) => system === 'history',
};

function checkDisjunct(c, d) {
  if (!d?.id?.startsWith(`${c.id}.d`)) fail(`${c.id}: bad disjunct id ${d?.id}`);
  const systemOk = SYSTEM_FOR_WHERE[d.where];
  if (!systemOk) fail(`${d.id}: bad where`);
  if (!systemOk(d.system)) fail(`${d.id}: system does not match where`);
}

/**
 * A criterion's skips in the order they are considered: its `skip`, then its
 * `thenSkip` where it has one. A `thenSkip` is a does-not-apply skip after an
 * unreachability `skip`: reachability is settled first, so it is available only
 * when every system the `skip` names was declared.
 */
export const skipsOf = (c) => [c.skip, c.thenSkip].filter((s) => s !== null && s !== undefined);

function checkSkipCondition(c) {
  if (c.thenSkip !== null && c.thenSkip !== undefined) {
    if (c.thenSkip?.kind !== 'does-not-apply' || c.thenSkip.system !== null) fail(`${c.id}: thenSkip must be a does-not-apply skip with no system`);
    if (c.skip?.kind !== 'unreachability') fail(`${c.id}: thenSkip follows an unreachability skip, and ${c.id} has none`);
  }
  if (c.skip === null) return;
  if (!SKIP_KINDS.has(c.skip?.kind)) fail(`${c.id}: bad skip kind`);
  const systemOk = c.skip.kind === 'unreachability' ? SYSTEMS.has(c.skip.system) || hostedList(c.skip.system) : c.skip.system === null;
  if (!systemOk) fail(`${c.id}: skip system does not match kind`);
}

function checkPlacement(c) {
  if (!['repo', 'app'].includes(c.scope)) fail(`${c.id}: bad scope`);
  if (!TAGS.has(c.tag)) fail(`${c.id}: bad tag`);
  if (c.title !== undefined && (typeof c.title !== 'string' || c.title.trim() === '')) fail(`${c.id}: title must be a non-empty string`);
  for (const field of ['group', 'reason', 'source']) {
    if (typeof c[field] !== 'string' || c[field].trim() === '') fail(`${c.id}: ${field} must be a non-empty string`);
  }
}

/**
 * The optional `parts` of a criterion: the separate practices it was merged
 * from. Its ways say how the parts count; a PASS names the parts that are
 * missing (lib/validate.mjs).
 */
function checkParts(c) {
  if (c.parts === undefined) return;
  if (!Array.isArray(c.parts) || c.parts.length < 2) fail(`${c.id}: parts must list at least two parts`);
  const seen = new Set();
  for (const p of c.parts) {
    if (typeof p?.id !== 'string' || !p.id.startsWith(`${c.id}.p`) || seen.has(p.id)) fail(`${c.id}: bad or repeated part id ${p?.id}`);
    seen.add(p.id);
    if (typeof p.text !== 'string' || p.text.trim() === '') fail(`${p.id}: text must be a non-empty string`);
  }
}

/** A criterion's parts, empty for one that has none. */
export const partsOf = (c) => c?.parts ?? [];

function checkCriterion(c) {
  checkPlacement(c);
  if (!Array.isArray(c.disjuncts) || c.disjuncts.length === 0) fail(`${c.id}: needs at least one disjunct`);
  for (const d of c.disjuncts) checkDisjunct(c, d);
  checkParts(c);
  if (!Array.isArray(c.overrides)) fail(`${c.id}: overrides must be an array`);
  for (const o of c.overrides) if (!o?.id?.startsWith(`${c.id}.o`)) fail(`${c.id}: bad override id ${o?.id}`);
  checkSkipCondition(c);
}

/**
 * The optional `startHere` block: the criteria a report lists first, in order,
 * for a team that does not know where to start. `status` says whether the
 * order is `proposed` or `confirmed`.
 */
function checkStartHere(table, ids) {
  const s = table.startHere;
  if (s === undefined) return;
  if (!['proposed', 'confirmed'].includes(s?.status)) fail('startHere.status must be proposed or confirmed');
  if (!Array.isArray(s.criteria) || s.criteria.length === 0) fail('startHere.criteria must be a non-empty array');
  if (new Set(s.criteria).size !== s.criteria.length) fail('startHere.criteria repeats an id');
  for (const id of s.criteria) if (!ids.has(id)) fail(`startHere names ${id}, which is not a criterion`);
}

/**
 * The optional `minimum` block: the criteria a project must meet to be "on AI
 * Coder" (D580). A run of the minimum assesses these only (lib/minimum.mjs).
 */
function checkMinimum(table, ids) {
  if (!('minimum' in table) || table.minimum === undefined) return;
  const m = table.minimum;
  if (m === null || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => k !== 'criteria')) fail('minimum must be an object with only a criteria list');
  if (!Array.isArray(m.criteria) || m.criteria.length === 0) fail('minimum.criteria must be a non-empty array');
  if (new Set(m.criteria).size !== m.criteria.length) fail('minimum.criteria repeats an id');
  for (const id of m.criteria) if (!ids.has(id)) fail(`minimum names ${id}, which is not a criterion`);
}

/** The ids a report lists first, in order; empty for a table with no `startHere`. */
export const startHereOf = (table) => table.startHere?.criteria ?? [];

/** Check a table's shape; throws on the first structural problem. */
export function checkTable(table) {
  if (typeof table?.tableVersion !== 'string') fail('tableVersion must be a string');
  if (!Array.isArray(table.criteria)) fail('criteria must be an array');
  const ids = new Set();
  for (const c of table.criteria) {
    if (!c?.id || ids.has(c.id)) fail(`missing or duplicate id ${c?.id}`);
    ids.add(c.id);
    checkCriterion(c);
  }
  if (!Array.isArray(table.observations)) fail('observations must be an array');
  checkStartHere(table, ids);
  checkMinimum(table, ids);
  return table;
}

// The sha256 of each loaded table's file, kept beside the table rather than on
// it: the table is frozen, and its criteria are the contract, not a place for
// bookkeeping.
const HASHES = new WeakMap();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * Load, check and freeze a criteria table. Its sha256 is over the file's text
 * with CRLF line endings read as LF: a Windows checkout (core.autocrlf) and an
 * installed copy of the same release hash alike, so a report finished on one
 * renders on the other. Any other byte still counts.
 */
export function loadTable(path = TABLE_PATH) {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  const table = deepFreeze(checkTable(JSON.parse(text)));
  HASHES.set(table, sha256(text));
  return table;
}

/**
 * The sha256 (hex) a report records for the table it was finished against: of
 * the file's LF-normalised text for a table `loadTable` read, otherwise of the table's JSON
 * text (a table built in memory, as tests do).
 */
export function tableSha256(table) {
  return HASHES.get(table) ?? sha256(JSON.stringify(table));
}

/** Index a table by criterion id. */
export function byId(table) {
  return new Map(table.criteria.map((c) => [c.id, c]));
}
