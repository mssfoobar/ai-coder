// Report validation: recompute everything mechanical, check every verdict
// against the structured table, reject anything that disagrees. A malformed or
// hostile report is rejected with errors; it never throws and is never valid.
import { isDeepStrictEqual } from 'node:util';
import { SelectionError } from './inventory.mjs';
import { outcomesShapeErrors } from './outcomes.mjs';
import { EFFORTS, proposalErrors } from './proposals.mjs';
import { provenanceErrors } from './provenance.mjs';
import { redactAll, trackedPathIn } from './redact.mjs';
import { BASES, UNKNOWN_REPOSITORY } from './repository.mjs';
import { computeMechanics, SCHEMA_VERSION } from './report.mjs';
import { AXES, entryKey as key, expectedEntries, scoreReport } from './score.mjs';
import { byId, partsOf, skipsOf, systemsOf } from './table.mjs';

const RESULTS = new Set(['PASS', 'FAIL', 'SKIP']);
// The enumerations references/remediation.md and report.schema.json define.
const FINDING_SYSTEMS = Object.freeze(['forge', 'tracker', 'history']);
const RISK_TRIGGERS = Object.freeze(['none', 'security', 'authorization', 'verification', 'destructive-recovery', 'self-change']);
// A repository-scope entry reads `<criterion> (repository)`: a bare `secret_exclusion:` would read
// as a credential to the redaction every printed line goes through.
const label = (criterion, app) => `${criterion} (${app ?? 'repository'})`;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStrArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isObjArray = (v) => Array.isArray(v) && v.every(isObj);
// A finish time is an ISO-8601 UTC timestamp, so history orders the same way everywhere.
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// A summary is one line: no line feed, carriage return, line or paragraph separator.
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** The kind of a declared system, never a value the draft could put there. */
const systemName = (h) => (['forge', 'tracker'].includes(h?.kind) ? h.kind : 'hosted system');
const notAnswering = (h, i) => `audit.hosted[${i}]: the declared ${systemName(h)} did not answer when the run started, so no report is produced; restore access and start the run again, or agree a new audit scope with the developer`;

function checkAuditShape(audit, errors) {
  if (!isStrArray(audit.roots) || audit.roots.length === 0) errors.push('audit.roots must list at least one root');
  if (!isStrArray(audit.exclusions)) errors.push('audit.exclusions must be recorded as a list of paths (empty when none)');
  if (!isObjArray(audit.hosted)) errors.push('audit.hosted must record the declared hosted systems (an empty list when none)');
  else for (const h of audit.hosted) if (!['forge', 'tracker'].includes(h.kind) || typeof h.instance !== 'string' || !h.instance) errors.push('audit.hosted entries need kind forge|tracker and an instance');
  if (!('verification' in audit)) errors.push('audit.verification must be recorded (null when no verification scope was selected)');
  if ('developerAdded' in audit && !isStrArray(audit.developerAdded)) errors.push('audit.developerAdded must be a list of directories');
}

/**
 * A declared hosted system the assessor recorded as not answering when the run
 * started stops the run: no FAIL or skip can stand for evidence nobody could
 * read. One error per such system, naming its index and kind, never its instance.
 */
export function unreachableErrors(audit) {
  const hosted = Array.isArray(audit?.hosted) ? audit.hosted : [];
  return hosted.flatMap((h, i) => (isObj(h) && h.reachable === false ? [notAnswering(h, i)] : []));
}

/**
 * Every declared system must be recorded as answering. Part of the full check
 * only, not of the shape a renderer reads: a report that records no
 * reachability still renders.
 */
function reachabilityErrors(audit) {
  return audit.hosted.flatMap((h, i) => {
    if (h.reachable === true) return [];
    if (h.reachable === false) return [notAnswering(h, i)];
    return [`audit.hosted[${i}]: record whether the declared ${systemName(h)} answered when the run started (reachable: true or false); a report is produced only when every declared system answered`];
  });
}

const AUDIT_PATH_FIELDS = Object.freeze(['roots', 'exclusions', 'developerAdded']);

/**
 * Each audit root, exclusion and developer-added directory must be a
 * repository-relative path (`.`, `./x` and `x/` as before). Roots and
 * developer-added directories must also name a tracked file or directory; an
 * exclusion need not, since assessors exclude untracked directories such as
 * `node_modules`. Errors name the field and index, never the value, which may
 * be the assessor's own absolute path.
 */
export function auditPathErrors(audit, tree) {
  const isTracked = trackedPathIn(tree);
  const errors = [];
  for (const field of AUDIT_PATH_FIELDS) {
    const list = audit?.[field];
    if (!Array.isArray(list)) continue;
    list.forEach((p, i) => {
      if (typeof p !== 'string') return;
      const at = `audit.${field}[${i}]`;
      if (!p || /^[/\\~]|^[A-Za-z]:/.test(p) || p.includes('\\') || p.split('/').includes('..')) errors.push(`${at} must be a repository-relative path: not empty, absolute, ~-prefixed, with a .. segment or with a backslash`);
      else if (field !== 'exclusions' && !isTracked(p)) errors.push(`${at} names no tracked file or directory of the checkout`);
    });
  }
  return errors;
}

// Before the entries are checked against the table, a verdict is named by its index.
function checkVerdictShape(v, i, errors) {
  const where = `verdicts[${i}]`;
  for (const field of ['disjuncts', 'checked']) if (field in v && !isObjArray(v[field])) errors.push(`${where}: ${field} must be a list of objects`);
  if ('overrides' in v && !isStrArray(v.overrides)) errors.push(`${where}: overrides must be a list of ids`);
  if (v.skip !== undefined && v.skip !== null && !isObj(v.skip)) errors.push(`${where}: skip must be an object or null`);
  if ('missing' in v && !isStrArray(v.missing)) errors.push(`${where}: missing must be a list of part ids`);
}

function checkBodyShape(report, errors) {
  if ('named' in report && !isStrArray(report.named)) errors.push('named must be a list of application names');
  if (!isObjArray(report.inventory)) errors.push('inventory must be a list of applications');
  if (!isObjArray(report.verdicts)) errors.push('verdicts must be a list of entries');
  else report.verdicts.forEach((v, i) => checkVerdictShape(v, i, errors));
  if (!isObjArray(report.observations)) errors.push('observations must be a list');
  if (!isObjArray(report.proposals ?? [])) errors.push('proposals must be a list');
  errors.push(...outcomesShapeErrors(report));
  checkFinishShape(report, errors);
}

/**
 * The typed fields report.schema.json publishes beyond what scoring needs: the
 * verification scope, each finding's system, each proposal's fields. Checked
 * by validation (so a draft is refused, naming the field), not by the
 * renderers, which read none of them as anything but text.
 */
function checkPublishedFields(report, errors) {
  const verification = report.audit.verification;
  if ('verification' in report.audit && verification !== null && !isObj(verification)) errors.push('audit.verification must be an object describing the selected verification scope, or null when none was selected');
  report.verdicts.forEach((v, i) => {
    for (const field of ['disjuncts', 'checked']) {
      (v[field] ?? []).forEach((d, j) => { if ('system' in d && !FINDING_SYSTEMS.includes(d.system)) errors.push(`verdicts[${i}].${field}[${j}].system must be one of ${FINDING_SYSTEMS.join(', ')} (or left out)`); });
    }
  });
  for (const [i, p] of (report.proposals ?? []).entries()) checkProposalShape(p, `proposals[${i}]`, errors);
}

/** A proposal's fields, as references/remediation.md defines them; `moves`, `kind` and the summary rule are checked against the report (lib/proposals.mjs). */
function checkProposalShape(p, at, errors) {
  if (typeof p.criterion !== 'string') errors.push(`${at}.criterion must be a criterion id`);
  for (const k of ['summary', 'acceptance']) if (typeof p[k] !== 'string' || !p[k].trim()) errors.push(`${at}.${k} must be a non-empty string`);
  if (!EFFORTS.includes(p.effort)) errors.push(`${at}.effort must be one of ${EFFORTS.join(', ')}`);
  if (typeof p.requiresReview !== 'boolean') errors.push(`${at}.requiresReview must be true or false`);
  if (p.riskTrigger !== undefined && p.riskTrigger !== null && !RISK_TRIGGERS.includes(p.riskTrigger)) errors.push(`${at}.riskTrigger must be one of ${RISK_TRIGGERS.join(', ')} (or null)`);
}

/** The fields finishReport sets: a finish time, the earlier reports and the changes. */
function checkFinishShape(report, errors) {
  const at = report.finishedAt;
  if (at !== undefined && at !== null && !(typeof at === 'string' && ISO_UTC.test(at))) errors.push('finishedAt must be an ISO-8601 UTC timestamp (or null for a draft)');
  for (const field of ['earlierReports', 'changes']) if (field in report && !isObjArray(report[field])) errors.push(`${field} must be a list of objects`);
}

/** Shape checks first, so later checks can assume types. Returns false when unusable. */
function checkShape(report, errors) {
  if (!isObj(report)) { errors.push('report must be an object'); return false; }
  if (!isObj(report.audit)) { errors.push('audit scope is missing'); return false; }
  checkAuditShape(report.audit, errors);
  checkBodyShape(report, errors);
  return errors.length === 0;
}

function checkInventory(report, mech, errors) {
  const stated = new Map();
  report.inventory.forEach((a, i) => {
    if (stated.has(a.id)) errors.push(`inventory[${i}] repeats an application id`);
    stated.set(a.id, a);
  });
  for (const app of mech.inventory) {
    const s = stated.get(app.id);
    if (!s) { errors.push(`inventory omits ${app.id}`); continue; }
    for (const field of ['dir', 'stack', 'size', 'sampleable', 'selection', 'developerAdded']) {
      if (s[field] !== app[field]) errors.push(`inventory ${app.id}.${field} differs from the recomputed ${JSON.stringify(app[field])}`);
    }
  }
  report.inventory.forEach((a, i) => { if (!mech.inventory.some((m) => m.id === a.id)) errors.push(`inventory[${i}] names an application the inventory rule does not find`); });
}

// A reason the helper recorded (a git error, a manifest's parse error) is free
// text, which finishReport redacts (and rids of the checkout's and home's
// paths) before writing: compare it in that form.
const sameRedacted = (a, b, tree) => isDeepStrictEqual(redactAll(a, { checkout: tree.localPaths }), redactAll(b, { checkout: tree.localPaths }));

function checkHistory(report, tree, errors) {
  if (!sameRedacted(report.history ?? null, tree.history ?? null, tree)) errors.push(`history differs from the checkout's ${JSON.stringify(redactAll(tree.history ?? null, { checkout: tree.localPaths }))}`);
}

/** The repository identity is the helper's, from git: the assessor cannot state another. */
function checkRepository(report, tree, errors) {
  const stated = report.repository;
  const actual = tree.repository ?? UNKNOWN_REPOSITORY;
  if (!isObj(stated) || !BASES.includes(stated.basis) || !(stated.id === null || typeof stated.id === 'string') || !(stated.remote === null || typeof stated.remote === 'string')) {
    errors.push(`repository must record the repository's id, basis (${BASES.join(', ')}) and remote`);
  } else if (!isDeepStrictEqual({ id: stated.id, basis: stated.basis, remote: stated.remote }, { ...actual }) || Object.keys(stated).length !== 3) {
    errors.push(`repository differs from the checkout's ${JSON.stringify(actual)}`);
  }
}

function checkRevision(report, tree, errors) {
  const stated = report.revision;
  const actual = tree.revision ?? { commit: null, clean: null };
  if (!isObj(stated)) { errors.push('revision must record the assessed commit and whether the tree was clean'); return; }
  if (stated.commit !== actual.commit) errors.push(`revision.commit differs from the checkout's ${actual.commit ?? 'no commit'}`);
  else if (stated.clean !== actual.clean) errors.push(`revision: the report says the tree was ${stated.clean ? 'clean' : 'not clean'}, but the checkout is ${actual.clean ? 'clean' : 'not clean'}`);
}

function checkMechanics(report, tree, errors) {
  const paths = auditPathErrors(report.audit, tree);
  if (paths.length) { errors.push(...paths); return null; }
  let mech;
  try {
    mech = computeMechanics({ tree, audit: report.audit, named: report.named ?? [], ...(Object.hasOwn(report, 'sampleSize') ? { sampleSize: report.sampleSize } : {}) });
  } catch (err) {
    if (err instanceof SelectionError) { errors.push(`selection: ${err.message}`); return null; }
    throw err;
  }
  checkInventory(report, mech, errors);
  checkHistory(report, tree, errors);
  checkRevision(report, tree, errors);
  checkRepository(report, tree, errors);
  return mech;
}

function checkEntries(report, table, mech, errors) {
  const criteria = byId(table);
  const expected = new Map(expectedEntries(table, mech.selected).map((e) => [key(e.criterion, e.app), e]));
  const seen = new Set();
  report.verdicts.forEach((v, i) => {
    const c = criteria.get(v.criterion);
    if (!c) { errors.push(`verdicts[${i}] names a criterion that is not in the table`); return; }
    const k = key(v.criterion, v.app);
    // An entry the helper does not expect is named by its index: its application may be anything.
    const where = expected.has(k) ? label(v.criterion, v.app) : `verdicts[${i}] (${v.criterion})`;
    if (seen.has(k)) errors.push(`duplicate verdict for ${where}`);
    seen.add(k);
    if (!expected.has(k)) {
      if (c.scope === 'app') errors.push(`${where} does not name a selected application`);
      else errors.push(`unexpected verdict ${where}`);
    }
  });
  for (const [k, e] of expected) if (!seen.has(k)) errors.push(`missing verdict for ${label(e.criterion, e.app)}`);
  return { criteria, expected };
}

function checkDisjunctIds(v, c, errors) {
  const known = new Set(c.disjuncts.map((d) => d.id));
  for (const field of ['disjuncts', 'checked']) (v[field] ?? []).forEach((d, j) => { if (!known.has(d.id)) errors.push(`${label(v.criterion, v.app)}: ${field}[${j}] is not a disjunct of ${c.id}`); });
}

function checkPass(v, c, { declared }, errors) {
  const where = label(v.criterion, v.app);
  const byDisjunct = new Map(c.disjuncts.map((d) => [d.id, d]));
  const holding = (v.disjuncts ?? []).filter((d) => d.holds === true && byDisjunct.has(d.id));
  if (!holding.length) errors.push(`${where}: PASS names no holding disjunct of ${c.id}`);
  for (const d of holding) {
    if (typeof d.found !== 'string' || !d.found.trim()) errors.push(`${where}: holding disjunct ${d.id} must say what was found`);
    const t = byDisjunct.get(d.id);
    const missing = t.where === 'hosted' ? systemsOf(t.system).filter((s) => !declared.has(s)) : [];
    if (missing.length) errors.push(`${where}: ${d.id} is in ${missing.join(' and ')}, which the audit did not declare, so it cannot hold`);
  }
  if ((v.overrides ?? []).length) errors.push(`${where}: PASS with a triggered overriding condition`);
}

/** The undeclared systems a hosted disjunct needs, any one of which a FAIL's "not checked" may name; null when the audit could look at it. */
function requiredNotChecked(d, ctx) {
  if (d.where !== 'hosted') return null;
  const missing = systemsOf(d.system).filter((s) => !ctx.declared.has(s));
  return missing.length ? missing : null;
}

function checkFailDisjunct(where, d, got, ctx, errors) {
  if (!got || typeof got.found !== 'string' || !got.found.trim()) return errors.push(`${where}: FAIL does not report disjunct ${d.id} with what was found`);
  const missing = requiredNotChecked(d, ctx);
  if (missing && (got.found !== 'not checked' || !missing.includes(got.system) || got.holds)) {
    return errors.push(`${where}: hosted disjunct ${d.id} is in undeclared ${missing.join(' and ')}, so it must read "not checked" with system ${missing.join(' or ')}`);
  }
  if (d.where === 'history' && got.found.trim().toLowerCase() === 'not checked') {
    if (got.system !== 'history') errors.push(`${where}: history disjunct ${d.id} left "not checked" must name system history`);
    if (ctx.fullHistory) errors.push(`${where}: history disjunct ${d.id} is "not checked", but the checkout holds full history`);
  }
  return undefined;
}

function checkFail(v, c, ctx, errors) {
  const where = label(v.criterion, v.app);
  const listed = new Map((v.disjuncts ?? []).map((d) => [d.id, d]));
  for (const d of c.disjuncts) checkFailDisjunct(where, d, listed.get(d.id), ctx, errors);
  const overrideIds = new Set(c.overrides.map((o) => o.id));
  (v.overrides ?? []).forEach((o, j) => { if (!overrideIds.has(o)) errors.push(`${where}: overrides[${j}] is not an overriding condition of ${c.id}`); });
  if ((v.disjuncts ?? []).some((d) => d.holds === true) && !(v.overrides ?? []).length) errors.push(`${where}: FAIL with a holding disjunct must list the overriding FAIL condition that triggered`);
}

function checkUnreachableSkip(where, v, c, ctx, errors) {
  const allowed = systemsOf(c.skip.system);
  if (!allowed.includes(v.skip.system)) errors.push(`${where}: skip.system differs from the table's skip for ${c.id}, which names ${allowed.join(' or ')}`);
  else if (ctx.declared.has(v.skip.system)) errors.push(`${where}: skip names ${v.skip.system}, which the audit declared`);
  if (v.skip.system === 'history' && ctx.fullHistory) errors.push(`${where}: skip names history, but the checkout holds full history`);
  const checked = new Map((v.checked ?? []).map((d) => [d.id, d]));
  for (const d of c.disjuncts.filter((x) => x.where === 'in-tree')) {
    const got = checked.get(d.id);
    if (!got || typeof got.found !== 'string' || !got.found.trim()) errors.push(`${where}: unreachability skip does not record in-tree disjunct ${d.id}`);
    else if (got.holds) errors.push(`${where}: in-tree disjunct ${d.id} holds, so the criterion passes rather than skips`);
  }
}

/** A does-not-apply thenSkip is considered only once the criterion's unreachability skip does not apply. */
function checkReachableFirst(where, c, ctx, errors) {
  const missing = systemsOf(c.skip.system).filter((s) => (s === 'history' ? !ctx.fullHistory : !ctx.declared.has(s)));
  if (missing.length) errors.push(`${where}: skipped as does-not-apply, but ${missing.join(' and ')} ${missing.length > 1 ? 'were' : 'was'} not declared, so its unreachability skip applies first`);
}

function checkSkip(v, c, ctx, errors) {
  const where = label(v.criterion, v.app);
  const skips = skipsOf(c);
  if (!skips.length) return errors.push(`${where}: skipped, but ${c.id} is not skippable`);
  const s = skips.find((x) => x.kind === v.skip?.kind);
  if (!s) return errors.push(`${where}: skip.kind differs from the table's ${skips.map((x) => x.kind).join(' or ')}`);
  if (s.kind === 'unreachability') checkUnreachableSkip(where, v, c, ctx, errors);
  else if (v.skip.system !== null && v.skip.system !== undefined) errors.push(`${where}: a does-not-apply skip names no system`);
  else if (s === c.thenSkip) checkReachableFirst(where, c, ctx, errors);
  return undefined;
}

/**
 * The parts a verdict names as missing (`missing`): only on a PASS of a
 * criterion with parts, where it is required (empty when none is missing);
 * each a part of that criterion, named once, and never every part, since a
 * PASS needs one part that holds.
 */
function checkMissing(v, c, errors) {
  const where = label(v.criterion, v.app);
  const parts = partsOf(c);
  if (!('missing' in v)) {
    if (v.result === 'PASS' && parts.length) errors.push(`${where}: a PASS of ${c.id} lists the parts that are missing in missing, an empty list when none is`);
    return;
  }
  if (!parts.length) return errors.push(`${where}: missing is only for a criterion with parts`);
  if (v.result !== 'PASS') return errors.push(`${where}: missing is only for a PASS`);
  const known = new Set(parts.map((p) => p.id));
  const seen = new Set();
  v.missing.forEach((id, j) => {
    if (!known.has(id)) errors.push(`${where}: missing[${j}] is not a part of ${c.id}`);
    else if (seen.has(id)) errors.push(`${where}: missing[${j}] repeats a part`);
    seen.add(id);
  });
  if ([...known].every((id) => seen.has(id))) errors.push(`${where}: a PASS with every part missing is a FAIL`);
  return undefined;
}

function checkVerdicts(report, { criteria, expected }, tree, errors) {
  const ctx = { declared: new Set(report.audit.hosted.map((h) => h.kind)), fullHistory: tree.history?.full === true };
  for (const v of report.verdicts) {
    const c = criteria.get(v.criterion);
    // An unknown or unexpected entry is already an error, named by its index.
    if (!c || !expected.has(key(v.criterion, v.app))) continue;
    if (!RESULTS.has(v.result)) { errors.push(`${label(v.criterion, v.app)}: result must be PASS, FAIL or SKIP`); continue; }
    checkDisjunctIds(v, c, errors);
    if (typeof v.summary !== 'string' || v.summary.trim() === '') errors.push(`${label(v.criterion, v.app)}: needs a one-line summary of what was found`);
    else if (LINE_BREAK.test(v.summary)) errors.push(`${label(v.criterion, v.app)}: summary must be one line`);
    checkMissing(v, c, errors);
    if (v.result === 'PASS') checkPass(v, c, ctx, errors);
    else if (v.result === 'FAIL') checkFail(v, c, ctx, errors);
    else checkSkip(v, c, ctx, errors);
  }
}

function checkObservations(report, table, errors) {
  const stated = new Map(report.observations.map((o) => [o.id, o]));
  for (const o of table.observations) {
    const s = stated.get(o.id);
    if (!s) errors.push(`observation ${o.id} is missing`);
    else if (!isStrArray(s.evidence) || s.evidence.length === 0) errors.push(`observation ${o.id} has no evidence entry`);
  }
  report.observations.forEach((s, i) => {
    if (!table.observations.some((o) => o.id === s.id)) errors.push(`observations[${i}] is not in the table`);
    if ('result' in s || 'verdict' in s) errors.push(`observations[${i}] carries a verdict; observations are reported, not scored`);
  });
}

function checkScores(report, table, mech, errors) {
  const scores = report.scores;
  if (!isObj(scores)) return errors.push('scores are missing');
  if (Object.keys(scores).some((k) => !AXES.includes(k))) errors.push(`scores may hold only ${AXES.join(' and ')}`);
  // Recomputed from the helper's own selection, never from the report's inventory rows.
  const recomputed = scoreReport(report, table, mech.selected);
  for (const axis of AXES) {
    if (!isDeepStrictEqual(scores[axis] ?? null, recomputed[axis])) errors.push(`scores.${axis} differs from the value recomputed from the verdicts`);
  }
  return undefined;
}

function checkProposals(report, { criteria }, errors) {
  errors.push(...proposalErrors(report, criteria));
}

/** The shape errors alone: what must hold before a draft can be scored at all. */
export function shapeErrors(report) {
  const errors = [];
  checkShape(report, errors);
  return errors;
}

/**
 * Validate a report against the table and the tree it was assessed on. This is
 * the full check, and it needs the checkout: finishReport runs it once, before
 * anything is written. Rendering a finished report does not repeat it.
 */
export function validateReport(report, { table, tree }) {
  const errors = [];
  try {
    if (!checkShape(report, errors)) return { valid: false, errors };
    errors.push(...reachabilityErrors(report.audit));
    checkPublishedFields(report, errors);
    if (report.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion must be ${SCHEMA_VERSION}`);
    // A report always records its outcome signals (finishReport computes them).
    if (!('outcomes' in report)) errors.push('outcomes must record the outcome signals (createReport writes them, each not checked until records are collected)');
    else if (!('signals' in report.outcomes)) errors.push('outcomes.signals must hold exactly agent_pr_clean_merge, revert_rate and ci_first_push_pass, each an object');
    if (report.tableVersion !== table.tableVersion) errors.push(`tableVersion must be ${table.tableVersion}`);
    // A finished report (finishReport sets both) says which report it is and what made it.
    if ('reportId' in report || 'provenance' in report) errors.push(...provenanceErrors(report, table));
    const mech = checkMechanics(report, tree, errors);
    if (mech) {
      const entries = checkEntries(report, table, mech, errors);
      checkVerdicts(report, entries, tree, errors);
      checkProposals(report, entries, errors);
      checkScores(report, table, mech, errors);
    }
    checkObservations(report, table, errors);
  } catch (err) {
    errors.push(`report could not be checked: ${err.message}`);
  }
  return { valid: errors.length === 0, errors };
}
