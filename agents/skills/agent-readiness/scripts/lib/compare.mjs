// Comparing two reports (spec: Comparable results, and Table hash in comparison
// in evolve-agentic-readiness-criteria). A score difference is only
// stated when the methodology is the same, and only between two reports of the
// same repository: a report whose repository is unknown compares with nothing. The assessed revision is not part of
// the methodology: comparing two commits is the ordinary use, so the comparison
// states both revisions and never marks them a difference.
import { isDeepStrictEqual } from 'node:util';

const selectedOf = (report) => report.inventory.filter((a) => a.selection !== 'not-selected').map((a) => a.id).sort();

/**
 * How the applications were chosen. A named subset is not a full run even
 * when it holds the same applications: it is a focused run.
 */
export function selectionMethod(report) {
  const labels = new Set(report.inventory.map((a) => a.selection));
  if (labels.has('developer-selected')) return 'named';
  return 'every application with code';
}

// Roots, exclusions and declared systems are sets: the order a draft lists them in is not methodology.
const asSet = (list) => [...(list ?? [])].map((x) => (typeof x === 'string' ? x : JSON.stringify([x.kind, x.instance]))).sort();

const repositoryId = (r) => (typeof r.repository?.id === 'string' ? r.repository.id : null);

/** The table file's recorded sha256, or null when the report records none. */
export const tableHash = (r) => (typeof r.provenance?.table?.sha256 === 'string' ? r.provenance.table.sha256 : null);

// [name, value, same?]: values are compared deep-equal unless the facet says otherwise.
const FACETS = [
  // Two reports are of one repository only when both know which it is and it is the same one.
  ['repository', repositoryId, (a, b) => a !== null && a === b],
  ['table version', (r) => r.tableVersion],
  // Two tables with one version string are still two tables. A report with no
  // recorded hash is compared on its version alone.
  ['table hash', tableHash, (a, b) => a === null || b === null || a === b],
  ['audit roots', (r) => asSet(r.audit.roots)],
  ['audit exclusions', (r) => asSet(r.audit.exclusions)],
  ['declared hosted systems', (r) => asSet(r.audit.hosted)],
  ['verification scope', (r) => r.audit.verification],
  ['selected applications', selectedOf],
  ['selection method', selectionMethod],
];

export function compareReports(left, right) {
  const revisions = { left: left.revision?.commit ?? null, right: right.revision?.commit ?? null };
  const differences = FACETS
    .filter(([, get, same = isDeepStrictEqual]) => !same(get(left), get(right)))
    .map(([name, get]) => ({ facet: name, left: get(left), right: get(right) }));
  if (differences.length) return { equivalent: false, differences, revisions };
  const delta = (axis) => {
    const a = left.scores?.[axis];
    const b = right.scores?.[axis];
    if (!a || !b) return null;
    return { level: b.level - a.level, rate: { from: a.rate.display, to: b.rate.display }, pass: b.pass - a.pass, fail: b.fail - a.fail };
  };
  return { equivalent: true, differences: [], revisions, delta: { general: delta('general') } };
}
