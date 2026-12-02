// Scoring and levels: the
// level is the overall pass rate in 20% bands, computed on exact fractions;
// does-not-apply skips leave the rate, unreachability skips count as not
// passing. Each test is named after its spec scenario.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TABLE, checkTable, renderHtml, renderMarkdown, validateReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { levelFor, meanRate } from '../../skills/agent-readiness/scripts/lib/score.mjs';
import { asFinished, complete, crit, elementsOf, fail, find, miniTable, pageOf, rescore, scenario, scoreOf, skip, textOf } from './helpers.mjs';

const exact = (rate) => (rate ? `${rate.num}/${rate.den}` : null);
const passFail = (passed, failed) => [...Array(passed).fill(1), ...Array(failed).fill(0)];
/** A table of `n` repo criteria c0…c(n-1). */
const repoTable = (n, extra = []) => miniTable([...Array.from({ length: n }, (_, i) => [`c${i}`]), ...extra]);
const rowsFrom = (results) => results.map((r, i) => [`c${i}`, r ? 'PASS' : 'FAIL']);

scenario('Every criterion has a reason and a group', () => {
  for (const c of TABLE.criteria) {
    assert.ok(c.reason.trim() && c.source.trim() && c.group.trim(), `${c.id} has a reason, source and group`);
    assert.ok(!Object.hasOwn(c, 'difficulty'), `${c.id} carries no difficulty: the level bands replaced it`);
  }
  const base = miniTable([['ok']]).criteria[0];
  const broken = [
    ['reason', { reason: '' }],
    ['source', { source: ' ' }],
    ['group', { group: undefined }],
  ];
  for (const [field, change] of broken) {
    const table = { tableVersion: '9.0', observations: [], criteria: [{ ...base, id: 'bad', disjuncts: [{ ...base.disjuncts[0], id: 'bad.d1' }], ...change }] };
    assert.throws(() => checkTable(table), new RegExp(`bad: ${field}`), `a missing or empty ${field} is rejected`);
  }
});

scenario('Level from the overall pass rate', () => {
  // 63 of 100 repository criteria pass: 63.0%.
  const table = repoTable(100);
  const score = scoreOf(table, rowsFrom(passFail(63, 37)));
  assert.equal(score.rate.display, '63.0%');
  assert.equal(score.level, 4);
});

scenario('Band boundaries', () => {
  const rates = [[0, 1], [199, 1000], [1, 5], [399, 1000], [2, 5], [599, 1000], [3, 5], [799, 1000], [4, 5], [1, 1]];
  assert.deepEqual(rates.map(([n, d]) => levelFor(n, d)), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  // The same edges reached through real verdicts: 20 criteria, 4 passing is exactly 20%.
  assert.equal(scoreOf(repoTable(20), rowsFrom(passFail(4, 16))).level, 2);
  assert.equal(scoreOf(repoTable(20), rowsFrom(passFail(3, 17))).level, 1);
});

scenario('Boundary judged before rounding', () => {
  // 54 PASS + 13 FAIL repository criteria, one app criterion passing on 2 of 3
  // applications and one passing on 1 of 2 with the third does-not-apply.
  const table = repoTable(67, [['appA', 'app'], ['appB', 'app', 'does-not-apply']]);
  const rows = [
    ...rowsFrom(passFail(54, 13)),
    ['appA', 'PASS', 'x'], ['appA', 'PASS', 'y'], ['appA', 'FAIL', 'z'],
    ['appB', 'PASS', 'x'], ['appB', 'FAIL', 'y'], ['appB', 'SKIP', 'z'],
  ];
  const score = scoreOf(table, rows, ['x', 'y', 'z']);
  assert.equal(exact(score.rate), '331/414');
  assert.equal(score.rate.display, '80.0%');
  assert.equal(score.level, 4, 'judged on the fraction, below 4/5, not on the rounded 80.0%');
});

scenario('Exact arithmetic at a boundary', () => {
  const thirds = [{ passed: 1, counted: 3 }, ...Array(4).fill({ passed: 2, counted: 3 })];
  for (const order of [thirds, [...thirds].reverse()]) {
    const rate = meanRate(order);
    assert.equal(exact(rate), '3/5');
    assert.equal(levelFor(rate.num, rate.den), 4);
  }
  // Control: the floating-point mean in this order falls below 0.6.
  assert.ok([1 / 3, 2 / 3, 2 / 3, 2 / 3, 2 / 3].reduce((a, b) => a + b) / 5 < 0.6, 'the float mean would have been level 3');
});

scenario('Partly unreachable criterion', () => {
  const table = miniTable([['flaky', 'app', 'unreachability']]);
  const score = scoreOf(table, [['flaky', 'SKIP', 'x'], ['flaky', 'SKIP', 'y'], ['flaky', 'PASS', 'z']], ['x', 'y', 'z']);
  assert.deepEqual(score.criteria.flaky, { passed: 1, counted: 3 });
  assert.deepEqual(score.couldNotCheck, [{ criterion: 'flaky', entries: 2, system: 'forge' }]);
  assert.equal(score.tags.forge, 3, 'its determinism tag counts all three counted entries');
});

scenario('Empty category', () => {
  const table = miniTable([['a', 'repo', null, 'Kept'], ['b', 'repo', 'does-not-apply', 'Empty']]);
  const score = scoreOf(table, [['a', 'PASS'], ['b', 'SKIP']]);
  assert.equal(score.categories.Empty, null);
  assert.equal(score.categories.Kept.display, '100.0%');
  // In a real report: every criterion of one category skipped as does-not-apply.
  const GROUP = 'Production loop';
  const ctx = complete();
  const dna = TABLE.criteria.filter((c) => c.group === GROUP);
  assert.ok(dna.length > 0 && dna.every((c) => c.skip?.kind === 'does-not-apply'), 'fixture: every criterion in this group can skip as does-not-apply');
  for (const v of ctx.report.verdicts.filter((x) => dna.some((c) => c.id === x.criterion))) skip(v, crit(v.criterion));
  rescore(ctx);
  assert.equal(ctx.report.scores.general.categories[GROUP], null);
  assert.match(renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table }), new RegExp(`${GROUP} no scored criteria`));
  const page = pageOf(renderHtml(asFinished(ctx.report, ctx.table), { table: ctx.table }));
  const rows = elementsOf(page.slice(page.indexOf('<h2 id="score">'), page.indexOf('<h2 ', page.indexOf('<h2 id="score">') + 1)), '<tr').map(textOf).map((r) => r.trim());
  const groups = [...new Set(TABLE.criteria.map((c) => c.group))];
  assert.deepEqual(rows.slice(1).map((r) => groups.find((g) => r.startsWith(g))), groups, 'one row per category, in table order');
  assert.equal(rows.find((r) => r.startsWith(GROUP)), `${GROUP} not scored`, 'the HTML says the empty category is not scored');
  assert.equal(rows.filter((r) => r.endsWith('not scored')).length, 1, 'and only that one');
});

scenario('Application criterion counts fractionally', () => {
  const table = miniTable([['perapp', 'app']]);
  const score = scoreOf(table, [['perapp', 'PASS', 'x'], ['perapp', 'PASS', 'y'], ['perapp', 'FAIL', 'z']], ['x', 'y', 'z']);
  assert.deepEqual(score.criteria.perapp, { passed: 2, counted: 3 });
  assert.deepEqual([score.pass, score.fail], [2, 1]);
  assert.equal(exact(score.rate), '2/3');
});

scenario('Does-not-apply leaves the rate, unreachability does not', () => {
  const table = miniTable([['dna', 'app', 'does-not-apply'], ['unreach', 'repo', 'unreachability']]);
  const score = scoreOf(table, [['dna', 'SKIP', 'x'], ['dna', 'PASS', 'y'], ['dna', 'PASS', 'z'], ['unreach', 'SKIP']], ['x', 'y', 'z']);
  assert.deepEqual(score.criteria.dna, { passed: 2, counted: 2 });
  assert.deepEqual(score.criteria.unreach, { passed: 0, counted: 1 });
  assert.equal(exact(score.rate), '1/2', 'the unreachable criterion scores 0 and counts');
  assert.deepEqual(score.couldNotCheck, [{ criterion: 'unreach', entries: 1, system: 'forge' }]);
});

scenario('Category pass rates', () => {
  const table = miniTable([['one', 'repo', null, 'Cat'], ['zero', 'repo', null, 'Cat'], ['twoThirds', 'app', null, 'Cat']]);
  const score = scoreOf(table, [['one', 'PASS'], ['zero', 'FAIL'], ['twoThirds', 'PASS', 'x'], ['twoThirds', 'PASS', 'y'], ['twoThirds', 'FAIL', 'z']], ['x', 'y', 'z']);
  assert.equal(exact(score.categories.Cat), '5/9');
  assert.equal(score.categories.Cat.display, '55.6%');
});

scenario('Every verdict skipped', () => {
  const table = miniTable([['one', 'repo', 'does-not-apply'], ['two', 'repo', 'does-not-apply']]);
  assert.equal(scoreOf(table, [['one', 'SKIP'], ['two', 'SKIP']]), null);
  // Control: an unreachability skip is counted, so a report of only unreachable entries has a rate.
  const unreachable = miniTable([['u', 'repo', 'unreachability']]);
  assert.deepEqual([scoreOf(unreachable, [['u', 'SKIP']]).rate.display, scoreOf(unreachable, [['u', 'SKIP']]).level], ['0.0%', 1]);
});

scenario('Undeclared hosted system cannot raise the level', () => {
  const table = miniTable([...Array.from({ length: 7 }, (_, i) => [`ok${i}`]), ...Array.from({ length: 3 }, (_, i) => [`hosted${i}`, 'repo', 'unreachability'])]);
  const declared = scoreOf(table, [...Array.from({ length: 7 }, (_, i) => [`ok${i}`, 'PASS']), ...Array.from({ length: 3 }, (_, i) => [`hosted${i}`, 'FAIL'])]);
  const undeclared = scoreOf(table, [...Array.from({ length: 7 }, (_, i) => [`ok${i}`, 'PASS']), ...Array.from({ length: 3 }, (_, i) => [`hosted${i}`, 'SKIP'])]);
  assert.deepEqual([exact(declared.rate), declared.level], ['7/10', 4]);
  assert.deepEqual([exact(undeclared.rate), undeclared.level], ['7/10', 4]);
  assert.deepEqual(undeclared.couldNotCheck.map((c) => c.criterion), ['hosted0', 'hosted1', 'hosted2']);
  assert.deepEqual(declared.couldNotCheck, []);
});

scenario('Forged score', () => {
  const ctx = complete();
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  rescore(ctx);
  const forgeries = [
    (s) => { s.level += 1; },
    (s) => { s.rate.display = '99.9%'; },
    (s) => { s.rate.num += 1; },
    (s) => { s.criteria.pr_templates.passed = 1; },
    (s) => { s.pass += 1; },
    (s) => { s.difficulties = { basic: null, intermediate: null, advanced: null }; },
    (s) => { s.categories[Object.keys(s.categories)[0]] = { num: 1, den: 2, display: '50.0%' }; },
    (s) => { s.tags.tree += 1; },
    (s) => { s.couldNotCheck.push({ criterion: 'pr_templates', entries: 1, system: 'forge' }); },
    (s) => { s.parts.repo.criteria += 1; },
  ];
  for (const [i, forge] of forgeries.entries()) {
    const copy = { ...ctx, report: structuredClone(ctx.report) };
    forge(copy.report.scores.general);
    const { errors } = validateReport(copy.report, { table: copy.table, tree: copy.tree });
    assert.ok(errors.some((e) => /scores\.general differs/.test(e)), `forgery ${i} is rejected`);
  }
});

// Two repository criteria scored plus one unreachable, two application criteria
// scored on x and y plus one does-not-apply on both.
const PARTS_TABLE = miniTable([['r1'], ['r2'], ['r3', 'repo', 'unreachability'], ['a1', 'app'], ['a2', 'app'], ['a3', 'app', 'does-not-apply']]);
const PARTS_ROWS = [['r1', 'PASS'], ['r2', 'FAIL'], ['r3', 'SKIP'], ['a1', 'PASS', 'x'], ['a1', 'FAIL', 'y'], ['a2', 'PASS', 'x'], ['a2', 'PASS', 'y'], ['a3', 'SKIP', 'x'], ['a3', 'SKIP', 'y']];

test('each part has its own rate, criterion count and entry counts', () => {
  const score = scoreOf(PARTS_TABLE, PARTS_ROWS, ['x', 'y']);
  assert.deepEqual(score.parts, {
    // r1 1, r2 0, r3 0: 1/3; entries 1 PASS, 1 FAIL (the skip is in neither).
    repo: { rate: { num: 1, den: 3, display: '33.3%' }, criteria: 3, pass: 1, fail: 1 },
    // a1 1/2, a2 1, a3 not scored: 3/4; entries 3 PASS, 1 FAIL.
    app: { rate: { num: 3, den: 4, display: '75.0%' }, criteria: 2, pass: 3, fail: 1 },
  });
  assert.deepEqual([score.pass, score.fail], [4, 2], 'control: the whole report');
});

test('the skips list records each skip with its kind and system', () => {
  const score = scoreOf(PARTS_TABLE, PARTS_ROWS, ['x', 'y']);
  assert.deepEqual(score.skips, [
    { criterion: 'a3', app: 'x', kind: 'does-not-apply', system: null },
    { criterion: 'a3', app: 'y', kind: 'does-not-apply', system: null },
    { criterion: 'r3', app: null, kind: 'unreachability', system: 'forge' },
  ]);
});

test('rates are reduced fractions', () => {
  const table = miniTable([['a'], ['b']]);
  assert.deepEqual(scoreOf(table, [['a', 'PASS'], ['b', 'PASS']]).rate, { num: 1, den: 1, display: '100.0%' });
  assert.deepEqual(scoreOf(table, [['a', 'FAIL'], ['b', 'FAIL']]).rate, { num: 0, den: 1, display: '0.0%' });
  assert.deepEqual(scoreOf(table, [['a', 'PASS'], ['b', 'FAIL']]).rate, { num: 1, den: 2, display: '50.0%' });
});
