// The to-do list: what a report leads with. Every criterion that did not pass,
// the table's "start here" criteria first and in the table's order, then the
// rest by category. Computed from the verdicts and the proposals alone, so both
// renderings show the same list and nobody writes it by hand.
import { startHereOf } from './table.mjs';
import { criterionTitle, howToCheck, missingParts, resultKind } from './ways.mjs';

/** A PASS that names parts of its criterion as missing. */
const hasGaps = (v) => resultKind(v) === 'pass' && Array.isArray(v.missing) && v.missing.length > 0;

/**
 * A criterion's state from its entries: pass, gaps (every counted entry passes,
 * and a pass misses parts), fail, partial (some applications pass), nc (not
 * checked), na, or none (no entry: no application was assessed).
 */
export function stateOf(entries) {
  if (entries.length === 0) return 'none';
  const kinds = entries.map(resultKind);
  if (kinds.includes('fail')) return kinds.includes('pass') ? 'partial' : 'fail';
  if (kinds.includes('nc')) return 'nc';
  if (kinds.includes('pass')) return entries.some(hasGaps) ? 'gaps' : 'pass';
  return 'na';
}

export const STATE_WORD = { pass: 'Done', gaps: 'Done, parts missing', fail: 'To do', partial: 'Partly done', nc: 'Not checked', na: 'Does not apply', none: 'Not assessed' };
const OPEN = new Set(['gaps', 'fail', 'partial', 'nc', 'none']);
/** Whether a state is open: anything but Done and Does not apply. */
export const isOpen = (state) => OPEN.has(state);
export const NOT_ASSESSED = 'No application was assessed, so this was not looked at. Name the directories to assess as applications when the scope is set, and run again.';

/** The systems an unchecked entry needed, for the "run again" advice. */
const neededBy = (entries) => [...new Set(entries.filter((v) => resultKind(v) === 'nc').flatMap((v) => [].concat(v.skip?.system ?? [])))];

function itemOf(c, entries, proposals) {
  const state = stateOf(entries);
  const open = entries.filter((v) => ['fail', 'nc'].includes(resultKind(v)));
  return {
    criterion: c.id,
    title: c.title ?? criterionTitle(c.id),
    group: c.group,
    scope: c.scope,
    state,
    reason: c.reason,
    // What was found, per entry that did not pass: the assessor's one-line summary.
    findings: open.map((v) => ({ app: v.app ?? null, kind: resultKind(v), summary: typeof v.summary === 'string' ? v.summary : '' })),
    // What a pass was given on, so a caveat the assessor recorded shows beside "Done".
    notes: entries.filter((v) => resultKind(v) === 'pass' && typeof v.summary === 'string' && v.summary).map((v) => ({ app: v.app ?? null, summary: v.summary })),
    // Each pass that misses parts of the criterion, with those parts' numbers and wording.
    gaps: entries.filter(hasGaps).map((v) => ({ app: v.app ?? null, missing: missingParts(v, c) })),
    passing: entries.filter((v) => resultKind(v) === 'pass').length,
    counted: entries.filter((v) => resultKind(v) !== 'na').length,
    howToCheck: state === 'nc' ? howToCheck(neededBy(entries)) : state === 'none' ? NOT_ASSESSED : null,
    proposals: proposals.filter((p) => p?.criterion === c.id),
  };
}

/**
 * The to-do list of a report, or null when the report stands on another table
 * (its criteria are then shown by identifier only). `startHere.items` holds
 * every start-here criterion, done or not, in the table's order; `groups` holds
 * the other criteria that are not done, by category in table order.
 */
export function todoList(report, table) {
  if (report.tableVersion !== table.tableVersion) return null;
  const byCriterion = new Map();
  for (const v of report.verdicts) byCriterion.set(v.criterion, [...(byCriterion.get(v.criterion) ?? []), v]);
  const proposals = Array.isArray(report.proposals) ? report.proposals : [];
  const item = (c) => itemOf(c, byCriterion.get(c.id) ?? [], proposals);
  const first = startHereOf(table);
  const criteria = new Map(table.criteria.map((c) => [c.id, c]));
  const start = first.map((id) => item(criteria.get(id)));
  const rest = table.criteria.filter((c) => !first.includes(c.id)).map(item).filter((i) => OPEN.has(i.state));
  const groups = [...new Set(rest.map((i) => i.group))].map((group) => ({ group, items: rest.filter((i) => i.group === group) }));
  const open = start.filter((i) => OPEN.has(i.state)).length + rest.length;
  return {
    startHere: { status: table.startHere?.status ?? null, items: start, open: start.filter((i) => OPEN.has(i.state)).length },
    groups,
    open,
    total: table.criteria.length,
  };
}

/** "3 of 7 start-here items are open; 21 other criteria are open." */
export function todoSummary(todo) {
  const s = todo.startHere;
  const others = todo.open - s.open;
  const first = s.items.length ? `${s.open} of ${s.items.length} start-here items ${s.open === 1 ? 'is' : 'are'} open` : 'The criteria table names no start-here items';
  return `${first}; ${others} other ${others === 1 ? 'criterion is' : 'criteria are'} open.`;
}

export const START_HERE_INTRO = 'Do these first, in this order. Each one makes every later change safer for an agent to make.';
/** Shown only for a table whose start-here order is `proposed` (table 1.0, against which its reports still render). */
export const START_HERE_PROPOSED = 'The order of this list is a proposal and has not been confirmed.';
export const TODO_INTRO = 'Everything else that did not pass, by category. The list matters more than the score.';
