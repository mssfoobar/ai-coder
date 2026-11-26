// The spot-check of flipped verdicts (spec: Spot-check of flipped verdicts,
// evolve-agentic-readiness-criteria). Every entry whose change since the base
// report can raise a score is listed for a person to check by hand, with the
// applications present in only one of the two reports. No sample is drawn.
//
// The base is the most recently finished earlier report of the same repository,
// at another revision, on the same criteria table (version and hash, or the
// version alone when either records no hash), whatever its other comparison
// facets: unlike `changes`, adding or removing an application does not empty
// the list. A report of the same revision is never the base, so finishing one
// draft twice does not make the first finish the second's base. The helper reads
// earlier reports after a shape check and does not authenticate them; who may
// write to the output directory is a process duty (SKILL.md, Scorer independence).
import { compareReports } from './compare.mjs';
import { entryKey } from './score.mjs';
import { byId, skipsOf } from './table.mjs';

export { NO_BASE, NO_SPOT_CHECK, noBaseText, readSpotCheck, SPOT_INTRO } from './report-text.mjs';

export const PASS = 'PASS';
export const FAIL = 'FAIL';
export const UNREACHABLE = 'SKIP (unreachability)';
export const NOT_APPLYING = 'SKIP (does-not-apply)';
export const STATES = Object.freeze([PASS, FAIL, UNREACHABLE, NOT_APPLYING]);


// The facets that make an earlier report another repository's or another table's.
const BASE_FACETS = new Set(['repository', 'table version', 'table hash']);
const str = (v) => (typeof v === 'string' ? v : null);
const byteCompare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** An entry's state, or null for a result or skip kind no report records. */
function stateOf(v) {
  if (v.result === 'PASS') return PASS;
  if (v.result === 'FAIL') return FAIL;
  if (v.result !== 'SKIP') return null;
  return v.skip?.kind === 'unreachability' ? UNREACHABLE : v.skip?.kind === 'does-not-apply' ? NOT_APPLYING : null;
}

/**
 * Whether a change can raise a score: out of not passing (a FAIL or an
 * unreachability skip) into PASS or out of the counted entries (a does-not-apply
 * skip), or from a does-not-apply skip into PASS.
 */
export const canRaise = (from, to) => ((from === FAIL || from === UNREACHABLE) && (to === PASS || to === NOT_APPLYING)) || (from === NOT_APPLYING && to === PASS);

/** The entries a report holds whose fields have the types a verdict gives them. */
const typed = (report) => report.verdicts.filter((v) => typeof v.criterion === 'string' && (v.app === null || v.app === undefined || typeof v.app === 'string') && typeof v.result === 'string');
const revisionOf = (report) => str(report?.revision?.commit);

/** The base among `earlier` (oldest first), or why there is none. */
function baseOf(current, earlier) {
  let sameRevision = false;
  for (let i = earlier.length - 1; i >= 0; i -= 1) {
    const report = earlier[i];
    let comparison;
    try {
      comparison = compareReports(report, current);
    } catch {
      continue;
    }
    if (comparison.differences.some((d) => BASE_FACETS.has(d.facet))) continue;
    if (revisionOf(report) === revisionOf(current)) { sameRevision = true; continue; }
    return { report };
  }
  return { reason: sameRevision ? 'same-revision' : 'no-earlier-report' };
}

/** The listed detail of a changed entry: the holding disjuncts of a PASS, the table's condition for a does-not-apply skip. */
function entryOf(v, from, to, c) {
  return {
    criterion: v.criterion,
    app: v.app ?? null,
    from,
    to,
    summary: str(v.summary),
    holding: to === PASS ? (v.disjuncts ?? []).filter((d) => d?.holds === true).map((d) => ({ id: str(d.id), found: str(d.found) })) : [],
    skipCondition: to === NOT_APPLYING ? str(skipsOf(c).find((s) => s.kind === 'does-not-apply')?.condition) : null,
  };
}

const appsOf = (verdicts) => new Set(verdicts.filter((v) => typeof v.app === 'string').map((v) => v.app));

/**
 * The spot-check of `current` against the reports in `earlier`: finished
 * reports the history can read, oldest first. Deterministic: the same report
 * and the same earlier reports give the same list.
 */
export function spotCheckFor(current, earlier, table) {
  const found = baseOf(current, earlier);
  if (!found.report) return { base: null, noBase: found.reason, entries: [], removedApplications: [], addedApplications: [] };
  const base = found.report;
  const baseVerdicts = typed(base);
  const before = new Map(baseVerdicts.map((v) => [entryKey(v.criterion, v.app ?? null), stateOf(v)]));
  const criteria = byId(table);
  const order = new Map(table.criteria.map((c, i) => [c.id, i]));
  const entries = current.verdicts.flatMap((v) => {
    const from = before.get(entryKey(v.criterion, v.app ?? null));
    const to = stateOf(v);
    return from && to && canRaise(from, to) ? [entryOf(v, from, to, criteria.get(v.criterion))] : [];
  }).sort((a, b) => (order.get(a.criterion) - order.get(b.criterion)) || (a.app === null ? -1 : b.app === null ? 1 : byteCompare(a.app, b.app)));
  const [was, now] = [appsOf(baseVerdicts), appsOf(current.verdicts)];
  return {
    base: { reportId: str(base.reportId), revision: revisionOf(base), finishedAt: str(base.finishedAt) },
    noBase: null,
    entries,
    removedApplications: [...was].filter((a) => !now.has(a)).sort(byteCompare),
    addedApplications: [...now].filter((a) => !was.has(a)).sort(byteCompare),
  };
}
