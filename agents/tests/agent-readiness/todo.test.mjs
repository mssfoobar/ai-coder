// The to-do list a report leads with (scripts/lib/todo.mjs): the table's
// start-here criteria first, in the table's order and whether done or not, then
// every other criterion that is not passing, by category in table order. It is
// computed from the verdicts and the proposals alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TABLE, checkTable } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { STATE_WORD, stateOf, todoList, todoSummary } from '../../skills/agent-readiness/scripts/lib/todo.mjs';
import { AUDIT, complete, crit, fail, find, miniTable, rescore, skip, verdictsFor } from './helpers.mjs';

/** A small table: rows of [id, scope, skipKind, group], with a start-here list. */
function tableOf(rows, startHere) {
  const t = miniTable(rows);
  return checkTable(startHere ? { ...t, startHere } : t);
}
const reportOf = (table, rows, proposals = []) => ({ tableVersion: table.tableVersion, verdicts: verdictsFor(table, rows), proposals });
const ids = (items) => items.map((i) => i.criterion);

test('stateOf: pass, fail, partial, not checked and does not apply, from a criterion\'s entries', () => {
  const table = tableOf([['a', 'app'], ['u', 'app', 'unreachability'], ['d', 'app', 'does-not-apply']]);
  const entries = (rows) => verdictsFor(table, rows);
  const cases = [
    ['pass', [['a', 'PASS', 'x'], ['a', 'PASS', 'y']]],
    ['fail', [['a', 'FAIL', 'x'], ['a', 'FAIL', 'y']]],
    ['partial', [['a', 'PASS', 'x'], ['a', 'FAIL', 'y']]],
    ['nc', [['u', 'SKIP', 'x']]],
    ['na', [['d', 'SKIP', 'x'], ['d', 'SKIP', 'y']]],
    // A does-not-apply application beside passing ones leaves the criterion passing, and beside failing ones failing.
    ['pass', [['d', 'PASS', 'x'], ['d', 'SKIP', 'y']]],
    ['fail', [['d', 'FAIL', 'x'], ['d', 'SKIP', 'y']]],
    // Not checked on one application, passing on another: still open, as not checked.
    ['nc', [['u', 'PASS', 'x'], ['u', 'SKIP', 'y']]],
    // A fail outranks an entry not checked: with a pass beside it the criterion is partly done, without one it fails.
    ['fail', [['u', 'FAIL', 'x'], ['u', 'SKIP', 'y']]],
    ['partial', [['u', 'FAIL', 'x'], ['u', 'SKIP', 'y'], ['u', 'PASS', 'z']]],
    // No entry at all (no application assessed): not assessed, which is open, never "does not apply".
    ['none', []],
  ];
  for (const [state, rows] of cases) assert.equal(stateOf(entries(rows)), state, JSON.stringify(rows));
  assert.deepEqual(STATE_WORD, { pass: 'Done', gaps: 'Done, parts missing', fail: 'To do', partial: 'Partly done', nc: 'Not checked', na: 'Does not apply', none: 'Not assessed' });
});

test('start-here items come first, in the table\'s start-here order, and include the ones that are done', () => {
  // The start-here order is not the criteria order, and spans two categories.
  const table = tableOf([['a', 'repo', null, 'One'], ['b', 'repo', null, 'One'], ['c', 'repo', null, 'Two'], ['d', 'repo', null, 'Two']], { status: 'confirmed', criteria: ['c', 'a'] });
  const todo = todoList(reportOf(table, [['a', 'PASS'], ['b', 'FAIL'], ['c', 'FAIL'], ['d', 'PASS']]), table);
  assert.deepEqual(todo.startHere.items.map((i) => [i.criterion, i.state]), [['c', 'fail'], ['a', 'pass']], 'in start-here order, the done one included');
  assert.deepEqual([todo.startHere.status, todo.startHere.open], ['confirmed', 1]);
  assert.deepEqual(todo.groups.map((g) => [g.group, ids(g.items)]), [['One', ['b']]], 'the rest: only what is not passing, and no start-here criterion again');
  assert.deepEqual([todo.open, todo.total], [2, 4]);
  assert.equal(todoSummary(todo), '1 of 2 start-here items is open; 1 other criterion is open.');
});

test('the rest are grouped by category in table order and hold only criteria not passing', () => {
  const table = tableOf([
    ['p1', 'repo', null, 'Zeta'], ['f1', 'repo', null, 'Zeta'], ['s1', 'repo', null, 'Start'],
    ['f2', 'app', null, 'Alpha'], ['n1', 'repo', 'unreachability', 'Alpha'], ['d1', 'repo', 'does-not-apply', 'Alpha'], ['p2', 'repo', null, 'Alpha'],
    ['f3', 'repo', null, 'Zeta'], ['allpass', 'repo', null, 'Quiet'],
  ], { status: 'proposed', criteria: ['s1'] });
  const todo = todoList(reportOf(table, [
    ['p1', 'PASS'], ['f1', 'FAIL'], ['s1', 'PASS'], ['f2', 'PASS', 'x'], ['f2', 'FAIL', 'y'], ['n1', 'SKIP'], ['d1', 'SKIP'], ['p2', 'PASS'], ['f3', 'FAIL'], ['allpass', 'PASS'],
  ]), table);
  // Zeta first (its first criterion is first in the table), not alphabetical; a category with nothing open is left out.
  assert.deepEqual(todo.groups.map((g) => [g.group, g.items.map((i) => [i.criterion, i.state])]), [
    ['Zeta', [['f1', 'fail'], ['f3', 'fail']]],
    ['Alpha', [['f2', 'partial'], ['n1', 'nc']]],
  ]);
  assert.equal(todoSummary(todo), '0 of 1 start-here items are open; 4 other criteria are open.');
  // What each item carries.
  const [partial, unchecked] = todo.groups[1].items;
  assert.deepEqual([partial.scope, partial.passing, partial.counted, partial.howToCheck], ['app', 1, 2, null]);
  assert.deepEqual(partial.findings, [{ app: 'y', kind: 'fail', summary: 'no condition holds' }], 'what was found, for the entry that did not pass');
  assert.equal(unchecked.howToCheck, 'Run the assessment again and declare forge access at the start.');
  assert.deepEqual(unchecked.findings.map((f) => f.kind), ['nc']);
});

test('nothing open: every start-here item is listed as done and the rest is empty', () => {
  const table = tableOf([['a'], ['b']], { status: 'proposed', criteria: ['b'] });
  const todo = todoList(reportOf(table, [['a', 'PASS'], ['b', 'PASS']]), table);
  assert.deepEqual([todo.startHere.items.map((i) => i.state), todo.groups, todo.open], [['pass'], [], 0]);
  assert.equal(todoSummary(todo), '0 of 1 start-here items are open; 0 other criteria are open.');
});

test('a table with no start-here list gives an empty start and every open criterion in the rest', () => {
  const table = tableOf([['a'], ['b']]);
  const todo = todoList(reportOf(table, [['a', 'FAIL'], ['b', 'PASS']]), table);
  assert.deepEqual([todo.startHere, ids(todo.groups[0].items)], [{ status: null, items: [], open: 0 }, ['a']]);
  assert.equal(todoSummary(todo), 'The criteria table names no start-here items; 1 other criterion is open.');
});

test('a start-here criterion that does not apply is listed and is not open; one with no entry is open, as not assessed', () => {
  const table = tableOf([['r'], ['perapp', 'app'], ['dna', 'repo', 'does-not-apply']], { status: 'proposed', criteria: ['perapp', 'dna', 'r'] });
  // No application was assessed, so the application criterion has no entry.
  const todo = todoList(reportOf(table, [['r', 'FAIL'], ['dna', 'SKIP']]), table);
  assert.deepEqual(todo.startHere.items.map((i) => [i.criterion, i.state, i.counted]), [['perapp', 'none', 0], ['dna', 'na', 0], ['r', 'fail', 1]]);
  assert.equal(todo.startHere.open, 2);
  assert.match(todo.startHere.items[0].howToCheck, /No application was assessed/);
});

test('proposals attach to their criterion, wherever it is listed, and to no other', () => {
  const table = tableOf([['a'], ['b', 'app'], ['c']], { status: 'proposed', criteria: ['a'] });
  const proposals = [
    { criterion: 'b', moves: ['x'], summary: 'first for b' },
    { criterion: 'a', summary: 'for a' },
    { criterion: 'b', moves: ['y'], summary: 'second for b' },
    { criterion: 'ghost', summary: 'names no criterion' },
    null,
  ];
  const todo = todoList(reportOf(table, [['a', 'FAIL'], ['b', 'FAIL', 'x'], ['b', 'FAIL', 'y'], ['c', 'FAIL']], proposals), table);
  assert.deepEqual(todo.startHere.items[0].proposals.map((p) => p.summary), ['for a']);
  const [b, c] = todo.groups[0].items;
  assert.deepEqual(b.proposals.map((p) => p.summary), ['first for b', 'second for b'], 'in the report\'s order');
  assert.deepEqual(c.proposals, []);
  // A report with no proposals list at all.
  assert.deepEqual(todoList({ tableVersion: table.tableVersion, verdicts: verdictsFor(table, [['a', 'FAIL']]) }, table).startHere.items[0].proposals, []);
});

test('a report on another table version gives no to-do list', () => {
  const table = tableOf([['a']], { status: 'proposed', criteria: ['a'] });
  const report = reportOf(table, [['a', 'FAIL']]);
  assert.notEqual(todoList(report, table), null, 'control: the same version gives one');
  assert.equal(todoList({ ...report, tableVersion: '0.1' }, table), null);
  assert.equal(todoList({ ...report, tableVersion: undefined }, table), null);
});

test('on the bundled table: seven start-here items in the agreed order, then the open criteria by category', () => {
  const ctx = complete({ audit: AUDIT });
  fail(find(ctx.report, 'tests_runnable', 'web'), crit('tests_runnable'));
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  fail(find(ctx.report, 'lint_format', 'svc'), crit('lint_format'));
  fail(find(ctx.report, 'lint_format', 'web'), crit('lint_format'));
  skip(find(ctx.report, 'monorepo_workspace'), crit('monorepo_workspace'));
  ctx.report.proposals = [{ criterion: 'pr_templates', kind: 'document', summary: 'Add a template', acceptance: 'tracked', effort: 'small', requiresReview: false, riskTrigger: null }];
  rescore(ctx);
  const todo = todoList(ctx.report, TABLE);
  assert.deepEqual(ids(todo.startHere.items), ['agents_md', 'tests_runnable', 'ci_checks_on_change', 'one_command_setup', 'independent_review', 'secrets_kept_out', 'agent_sandboxing']);
  assert.deepEqual(ids(todo.startHere.items), [...TABLE.startHere.criteria]);
  assert.deepEqual(todo.startHere.items.map((i) => i.state), ['pass', 'partial', 'pass', 'pass', 'pass', 'pass', 'pass']);
  assert.equal(todo.startHere.items[0].title, crit('agents_md').title, 'an item is named by the table\'s title');
  assert.deepEqual(todo.startHere.items[1].findings.map((f) => f.app), ['web']);
  // No hosted system was declared: work_item_defined, which only the tracker can show, is not checked.
  assert.deepEqual(todo.groups.map((g) => [g.group, g.items.map((i) => [i.criterion, i.state])]), [
    ['Code and checks', [['lint_format', 'fail']]],
    ['Way of working', [['pr_templates', 'fail'], ['work_item_defined', 'nc']]],
  ]);
  assert.ok(!ids(todo.groups.flatMap((g) => g.items)).includes('monorepo_workspace'), 'a criterion that does not apply is not something to do');
  assert.deepEqual(todo.groups[1].items[0].proposals.map((p) => p.summary), ['Add a template']);
  assert.deepEqual([todo.open, todo.total, todo.startHere.status], [4, 43, 'confirmed']);
  assert.equal(todoSummary(todo), '1 of 7 start-here items is open; 3 other criteria are open.');
});
