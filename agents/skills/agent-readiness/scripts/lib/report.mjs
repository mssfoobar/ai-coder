// Creating a report skeleton: the mechanical parts are computed here, so the
// assessor fills in verdicts and evidence only.
import { buildInventory, rejectSampleSize, selectApplications } from './inventory.mjs';
import { draftOutcomes } from './outcomes.mjs';
import { UNKNOWN_REPOSITORY } from './repository.mjs';
import { expectedEntries } from './score.mjs';
import { dirInScope, scopeTree } from './scope.mjs';

export const SCHEMA_VERSION = '4.0';

/**
 * Compute what a report must contain for this tree and audit scope. `audit` is
 * { roots, exclusions, hosted: [{kind, instance, reachable}], verification: null | {...},
 * developerAdded: [dirs] }. Throws SelectionError for an invalid selection,
 * including any `sampleSize` (every application with code is assessed).
 */
export function computeMechanics(options) {
  rejectSampleSize(options);
  const { tree, audit, named = [] } = options;
  const scoped = scopeTree(tree, audit);
  const inventory = buildInventory(scoped, { developerAdded: audit.developerAdded ?? [], inScope: (dir) => dirInScope(dir, audit) });
  const { selected, selection } = selectApplications(inventory, { named });
  return {
    inventory: inventory.map((app) => ({ ...app, selection: selection[app.id] })),
    selected,
  };
}

/**
 * A report skeleton with every expected verdict entry present and unresolved.
 * `run` takes optional `harness` and `model` strings; finishReport moves it into
 * `provenance.run`.
 */
export function createReport(options) {
  rejectSampleSize(options);
  const { table, tree, audit, named = [], run = {} } = options;
  const { inventory, selected } = computeMechanics({ tree, audit, named });
  const auditOut = {
    roots: audit.roots ?? ['.'],
    exclusions: audit.exclusions ?? [],
    // Whether each declared system answered is the assessor's to record when the run starts.
    hosted: (audit.hosted ?? []).map((h) => ({ ...h, reachable: h.reachable ?? null })),
    verification: audit.verification ?? null,
    developerAdded: audit.developerAdded ?? [],
  };
  const verdicts = expectedEntries(table, selected)
    .map((entry) => ({ ...entry, result: null, summary: null, disjuncts: [], overrides: [], skip: null, checked: [] }));
  return {
    schemaVersion: SCHEMA_VERSION,
    tableVersion: table.tableVersion,
    run,
    audit: auditOut,
    named,
    inventory,
    history: tree.history ?? null,
    revision: tree.revision ?? { commit: null, clean: null },
    repository: { ...(tree.repository ?? UNKNOWN_REPOSITORY) },
    verdicts,
    observations: table.observations.map((o) => ({ id: o.id, evidence: [] })),
    scores: null,
    proposals: [],
    finishedAt: null,
    earlierReports: [],
    changes: [],
    bridge: null,
    // Every signal not checked until the assessor collects pull request records
    // into `outcomes.records` from a declared forge; finishReport computes them.
    outcomes: draftOutcomes(auditOut),
  };
}
