// The trend across criteria table versions (spec: Trend across table versions
// and Bridge reports, evolve-agentic-readiness-criteria). Reports on different
// tables are never joined into one line: each table is its own segment, keyed
// on table version and table hash, with a labelled break between segments.
// Shared by both renderings, which escape every value they print; nothing here
// computes a score.

/** The comparison facets that name the table; a history entry differing only in these is a table break. */
export const TABLE_FACETS = Object.freeze(['table version', 'table hash']);

/**
 * A history entry's trend: `comparable`, `table-break` or `none`. For an
 * entry that records no trend (a report edited by hand), its `comparable` decides.
 */
export const trendOf = (e) => (e?.trend === 'comparable' || e?.trend === 'table-break' || e?.trend === 'none' ? e.trend : e?.comparable === true ? 'comparable' : 'none');

/** The trend of an earlier report against the new one, from compareReports' result. */
export function trendFrom(comparison) {
  if (comparison.equivalent) return 'comparable';
  return comparison.differences.every((d) => TABLE_FACETS.includes(d.facet)) ? 'table-break' : 'none';
}

const str = (v) => (typeof v === 'string' ? v : null);

/**
 * The table each point stands on: `points` are the history entries to place
 * (each with a `trend`, or only `comparable`), in order, then the report
 * itself. Returns one `{version, segment}` per entry and one for the report,
 * where `segment` is an index: equal indexes share a table. A comparable entry
 * is on the report's table. A table-break entry is keyed on its version and
 * hash; one with no hash joins the latest segment of its version, or keys on
 * the version alone when there is none.
 */
export function tablesOf(report, entries) {
  const self = { version: str(report.tableVersion), hash: str(report.provenance?.table?.sha256) };
  const raw = entries.map((e) => (trendOf(e) === 'table-break' ? { version: str(e.tableVersion), hash: str(e.tableSha256) } : self)).concat([self]);
  const keys = [];
  const keyOf = (t, i) => {
    if (t.hash !== null) return JSON.stringify([t.version, t.hash]);
    const later = raw.map((x, j) => ({ ...x, j })).filter((x) => x.hash !== null && x.version === t.version);
    // The latest hashed segment of this version, preferring one at or before this point.
    const before = later.filter((x) => x.j <= i);
    const pick = before.at(-1) ?? later.at(-1);
    return pick ? JSON.stringify([pick.version, pick.hash]) : JSON.stringify([t.version, null]);
  };
  return raw.map((t, i) => {
    const key = keyOf(t, i);
    if (!keys.includes(key)) keys.push(key);
    return { version: t.version, segment: keys.indexOf(key) };
  });
}

/** The text of a break between two tables: both versions, or the version and "(edited)" when only the hash differs. */
export const breakLabel = (from, to) => (from.version === to.version ? `Table ${from.version ?? '?'} (edited)` : `Table ${from.version ?? '?'} → ${to.version ?? '?'}`);

/** A bridge axis's figures in words, e.g. "general 65.1% → 52.4%, -12.7 points". */
export function bridgeAxisText(a) {
  const change = typeof a.change === 'number' && Number.isFinite(a.change) ? `${a.change > 0 ? '+' : ''}${a.change.toFixed(1)} points` : 'change unknown';
  return `${a.axis} ${a.from} → ${a.to}, ${change}`;
}

/** The note every bridge figure carries. */
export const BRIDGE_NOTE = 'The difference also holds run-to-run variation between the two assessments.';
/** What the bridge figures are, as both renderings label them. */
export const BRIDGE_LABEL = 'Change between tables at this revision';

const RATE_DISPLAY = /^(\d{1,3})\.(\d)%$/;
/** A rate's display (`65.1%`) in tenths of a point, or null when it is not one. */
function tenthsOf(display) {
  const m = typeof display === 'string' ? RATE_DISPLAY.exec(display) : null;
  const v = m ? Number(m[1]) * 10 + Number(m[2]) : null;
  return v !== null && v <= 1000 ? v : null;
}

/**
 * The bridge pair (spec: Bridge reports): when the new report was assessed from
 * a clean tree, the most recently finished earlier report of the same revision,
 * also from a clean tree, whose history entry is a table break. `candidates`
 * are `{report, entry}`, oldest first: the earlier report as read and its
 * history entry. For each axis both score, the earlier and new overall pass
 * rates and their difference, taken from the displayed rates so the figures
 * agree with what a reader sees. Null when no pair qualifies.
 */
export function bridgeFor(current, candidates) {
  const commit = current?.revision?.commit;
  if (current?.revision?.clean !== true || typeof commit !== 'string') return null;
  const pair = candidates.findLast(({ report, entry }) => entry?.trend === 'table-break' && report?.revision?.commit === commit && report?.revision?.clean === true);
  if (!pair) return null;
  const axes = ['general'].flatMap((axis) => {
    const from = pair.report.scores?.[axis]?.rate?.display;
    const to = current.scores?.[axis]?.rate?.display;
    const [a, b] = [tenthsOf(from), tenthsOf(to)];
    return a === null || b === null ? [] : [{ axis, from, to, change: (b - a) / 10 }];
  });
  return { reportId: str(pair.entry.reportId), tableVersions: { from: str(pair.entry.tableVersion), to: str(current.tableVersion) }, axes };
}
