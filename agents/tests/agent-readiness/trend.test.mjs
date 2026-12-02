// The trend across criteria table versions: the table hash in comparison,
// history entries' trend and table hash, per-table segments with a stated
// break between them, and the bridge pair at a table change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLE, checkTable, compareReports, finishReport, gitTree, renderHtml, renderMarkdown } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { tableSha256 } from '../../skills/agent-readiness/scripts/lib/table.mjs';
import { bridgeFor, tablesOf } from '../../skills/agent-readiness/scripts/lib/trend.mjs';
import { FORGE, REPO_FILES, asFinished, commit, committedRepo, complete, crit, elementsOf, find, pass, reportFor, scenario, textOf } from './helpers.mjs';

const OTHER_HASH = 'f'.repeat(64);

// ── fixtures: finishing on chosen tables ────────────────────────────────────

/**
 * A criteria table with the bundled table's criteria under `version`. Each call
 * makes a table with its own sha256 (an unloaded table hashes its JSON), and
 * `tag` changes a reason, so two calls with one tag on one version still differ
 * from the bundled file and from each other only when the tags differ.
 */
function tableOf(version, tag = '') {
  const t = structuredClone(TABLE);
  t.tableVersion = version;
  if (tag) t.criteria[0].reason += ` (${tag})`;
  return checkTable(t);
}

function setup(t) {
  const repo = committedRepo(REPO_FILES);
  const out = mkdtempSync(join(tmpdir(), 'readiness-trend-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  return { repo, out };
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Finish a draft of the checkout on `table` at `iso`; `edit` changes the draft first. */
function finishOn(ctx, table, iso, edit = () => {}) {
  const { report, tree } = reportFor(ctx.repo);
  report.tableVersion = table.tableVersion;
  edit(report, tree);
  const result = finishReport({ draft: report, table, tree, outDir: ctx.out, repoRoot: ctx.repo, now: () => new Date(iso) });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return { ...result, json: readJson(result.paths.json), html: readFileSync(result.paths.html, 'utf8'), md: readFileSync(result.paths.md, 'utf8') };
}

/**
 * The HTML's Earlier reports rows, oldest first, each [table version, mark]: the
 * mark is '' for a report on this table's line, or what sets it apart.
 */
function historyOf(html) {
  const at = html.indexOf('<h2 id="history">');
  if (at < 0) return [];
  return elementsOf(html.slice(at, html.indexOf('<h2 ', at + 1)), '<tr').slice(1).map((row) => {
    const m = /^\S+ \S+ \S+ (\S+) level \d, \S+%(?: \((.*)\))?$/.exec(textOf(row).trim());
    assert.ok(m, `a history row: ${textOf(row)}`);
    return [m[1], m[2] ?? ''];
  });
}
/** The Markdown's statements of where the criteria table changed, in order. */
const breaksOf = (md) => md.split('\n').filter((l) => l.startsWith('- The criteria table ')).map((l) => /^- The criteria table (.*) after report /.exec(l)[1].replace(/\\(.)/g, '$1'));
/** The Markdown's bridge line, or null when it shows none. */
const bridgeOf = (md) => md.split('\n').find((l) => l.includes('Change between tables at this revision'))?.replace(/\\(.)/g, '$1') ?? null;
const EDITED = 'was edited (2.0, same version, another table hash)';

// ── Table hash in comparison ────────────────────────────────────────────────

scenario('Same version, different table', () => {
  const a = asFinished(complete().report);
  const b = structuredClone(a);
  b.provenance.table.sha256 = OTHER_HASH;
  assert.equal(a.tableVersion, b.tableVersion, 'fixture: both on one table version');
  const cmp = compareReports(a, b);
  assert.equal(cmp.equivalent, false);
  assert.deepEqual(cmp.differences, [{ facet: 'table hash', left: a.provenance.table.sha256, right: OTHER_HASH }]);
  assert.ok(!('delta' in cmp), 'states no improvement or regression');
});

scenario('Same version and same table', () => {
  const a = asFinished(complete().report);
  const b = structuredClone(a);
  b.revision = { commit: 'b'.repeat(40), clean: true };
  const cmp = compareReports(a, b);
  assert.equal(cmp.equivalent, true);
  assert.deepEqual(cmp.differences, []);
  assert.notDeepEqual(cmp.revisions.left, cmp.revisions.right, 'fixture: the revisions differ');
});

scenario('Hash missing on one side', () => {
  const hashed = asFinished(complete().report);
  // A report that records no provenance at all (a draft, or a file edited by hand).
  const none = complete().report;
  const nullHash = structuredClone(hashed);
  nullHash.provenance.table.sha256 = null;
  for (const [left, right] of [[hashed, none], [none, hashed], [hashed, nullHash], [none, none]]) {
    const cmp = compareReports(left, right);
    assert.ok(!cmp.differences.some((d) => d.facet === 'table hash'));
    assert.equal(cmp.equivalent, true);
  }
  // Control: with no hash on one side, a version difference still counts.
  const older = structuredClone(none);
  older.tableVersion = '9.9';
  assert.notEqual(older.tableVersion, hashed.tableVersion, 'fixture: another version');
  assert.deepEqual(compareReports(hashed, older).differences.map((d) => d.facet), ['table version']);
});

// ── Trend across table versions ─────────────────────────────────────────────

scenario('Same table joins the line', (t) => {
  const ctx = setup(t);
  const v3 = tableOf('3.0');
  finishOn(ctx, v3, '2026-10-01T08:00:00.000Z');
  finishOn(ctx, v3, '2026-10-02T08:00:00.000Z');
  const r = finishOn(ctx, v3, '2026-10-03T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => [e.trend, e.comparable, e.tableSha256]), [['comparable', true, tableSha256(v3)], ['comparable', true, tableSha256(v3)]]);
  assert.deepEqual(historyOf(r.html), [['3.0', ''], ['3.0', '']], 'the HTML marks neither earlier report');
  assert.deepEqual(breaksOf(r.md), []);
});

scenario('Table change breaks the line', (t) => {
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  finishOn(ctx, v2, '2026-10-01T08:00:00.000Z');
  finishOn(ctx, v2, '2026-10-02T08:00:00.000Z');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-03T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => [e.trend, e.comparable, e.tableVersion, e.tableSha256]), [['table-break', false, '2.0', tableSha256(v2)], ['table-break', false, '2.0', tableSha256(v2)]]);
  assert.deepEqual(historyOf(r.html), [['2.0', 'another criteria table'], ['2.0', 'another criteria table']], 'the HTML sets the 2.0 reports apart');
  assert.deepEqual(breaksOf(r.md), ['changed from 2.0 to 3.0'], 'one break, between the 2.0 reports and the 3.0 report');
  assert.ok(r.md.includes(`- The criteria table changed from 2.0 to 3.0 after report ${r.json.earlierReports[1].reportId}.`), 'after the last 2.0 report');
});

scenario('Same version, different table breaks the line', (t) => {
  const ctx = setup(t);
  const edited = tableOf('2.0', 'edited');
  finishOn(ctx, edited, '2026-10-01T08:00:00.000Z');
  const r = finishOn(ctx, tableOf('2.0'), '2026-10-02T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => [e.trend, e.tableSha256]), [['table-break', tableSha256(edited)]]);
  assert.notEqual(r.json.earlierReports[0].tableSha256, r.json.provenance.table.sha256, 'it records its own table hash');
  assert.deepEqual(historyOf(r.html), [['2.0', 'another criteria table']]);
  assert.deepEqual(breaksOf(r.md), [EDITED]);
});

scenario('Earlier same-version tables stay apart', (t) => {
  const ctx = setup(t);
  finishOn(ctx, tableOf('2.0', 'H1'), '2026-10-01T08:00:00.000Z');
  finishOn(ctx, tableOf('2.0', 'H2'), '2026-10-02T08:00:00.000Z');
  const r = finishOn(ctx, tableOf('2.0', 'H3'), '2026-10-03T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => e.trend), ['table-break', 'table-break']);
  assert.deepEqual(historyOf(r.html), [['2.0', 'another criteria table'], ['2.0', 'another criteria table']]);
  assert.deepEqual(breaksOf(r.md), [EDITED, EDITED], 'three tables of one version: two breaks');
});

scenario('Other methodology differences are not on the trend', (t) => {
  const ctx = setup(t);
  const old = finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  // The earlier report also declared a forge: a methodology difference besides the table.
  writeFileSync(old.paths.json, JSON.stringify({ ...old.json, audit: { ...old.json.audit, hosted: FORGE } }));
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => [e.trend, e.comparable]), [['none', false]]);
  assert.deepEqual(historyOf(r.html), [['2.0', 'not comparable']], 'listed and marked, not as a table break');
  assert.deepEqual(breaksOf(r.md), [], 'and no table change is stated from it');
  assert.match(r.md, /\(not comparable\)/);
});

scenario('Changes are not taken across a break', (t) => {
  const ctx = setup(t);
  finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z', (d) => pass(find(d, 'pr_templates'), crit('pr_templates'), new Set()));
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.earlierReports[0].trend, 'table-break');
  assert.deepEqual(r.json.changes, [], 'pr_templates went from PASS to FAIL, but across a table change');
  assert.equal(r.html.includes('<h2 id="changes">') || r.md.includes('## Changes since'), false, 'neither rendering has a changes section');
});

scenario('Break stated in Markdown', (t) => {
  const ctx = setup(t);
  const first = finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  const entry = r.md.split('\n').find((l) => l.includes(first.json.reportId));
  assert.match(entry, /earlier table \(2\.0\)/);
  assert.ok(r.md.includes(`- The criteria table changed from 2.0 to 3.0 after report ${first.json.reportId}.`), 'the history states where the table changed');
  // Control: a history of comparable reports states no table change.
  const same = setup(t);
  finishOn(same, tableOf('3.0', 'x'), '2026-10-01T08:00:00.000Z');
  const r2 = finishOn(same, tableOf('3.0', 'x'), '2026-10-02T08:00:00.000Z');
  assert.doesNotMatch(r2.md, /earlier table|criteria table changed/);
});

scenario('Earlier history entries without a trend', (t) => {
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  const a = finishOn(ctx, v2, '2026-10-01T08:00:00.000Z');
  writeFileSync(a.paths.json, JSON.stringify({ ...a.json, audit: { ...a.json.audit, hosted: FORGE } }));
  finishOn(ctx, v2, '2026-10-02T08:00:00.000Z');
  const r = finishOn(ctx, v2, '2026-10-03T08:00:00.000Z');
  // A report edited by hand: its history entries keep `comparable` and lose their trend and table hash.
  const edited = structuredClone(r.json);
  for (const e of edited.earlierReports) { delete e.trend; delete e.tableSha256; }
  assert.deepEqual(edited.earlierReports.map((e) => e.comparable), [false, true]);
  assert.deepEqual(historyOf(renderHtml(edited, { table: v2 })), [['2.0', 'not comparable'], ['2.0', '']], '`comparable` decides: the comparable entry is on this table\'s line');
  const md = renderMarkdown(edited, { table: v2 });
  assert.deepEqual(breaksOf(md), []);
  assert.doesNotMatch(md, /earlier table/);
  assert.match(md, /\(not comparable\)/);
});

test('a local path or secret planted in an earlier report\'s table hash reaches no written file', (t) => {
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  const a = finishOn(ctx, v2, '2026-10-01T08:00:00.000Z');
  const secret = 'ghp_' + 'A'.repeat(36);
  writeFileSync(a.paths.json, JSON.stringify({ ...a.json, provenance: { ...a.json.provenance, table: { sha256: `${ctx.repo}/x ${secret}` } } }));
  const r = finishOn(ctx, v2, '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.earlierReports[0].trend, 'table-break', 'a different recorded hash breaks the trend');
  for (const text of [readFileSync(r.paths.json, 'utf8'), r.md, r.html]) {
    assert.ok(!text.includes(ctx.repo), 'no checkout path');
    assert.ok(!text.includes(secret), 'no secret');
  }
});

test('a history entry with no table hash joins the hashed segment of its version', (t) => {
  // A report on table 2.0 with no recorded hash, another on 2.0 with one, then a table bump.
  const report = { tableVersion: '3.0', provenance: { table: { sha256: 'c'.repeat(64) } } };
  const entries = [
    { trend: 'table-break', tableVersion: '2.0', tableSha256: null },
    { trend: 'table-break', tableVersion: '2.0', tableSha256: 'b'.repeat(64) },
  ];
  assert.deepEqual(tablesOf(report, entries).map((x) => x.segment), [0, 0, 1]);
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  const a = finishOn(ctx, v2, '2026-10-01T08:00:00.000Z');
  const hashless = structuredClone(a.json);
  delete hashless.provenance.table.sha256;
  writeFileSync(a.paths.json, JSON.stringify(hashless));
  commit(ctx.repo, { 'CHANGELOG.md': 'b\n' }, 'b');
  finishOn(ctx, v2, '2026-10-02T08:00:00.000Z');
  commit(ctx.repo, { 'CHANGELOG.md': 'c\n' }, 'c');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-03T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => e.trend), ['table-break', 'table-break'], 'fixture: two table-break entries');
  assert.equal(r.json.earlierReports[0].tableSha256 ?? null, null, 'fixture: the first records no hash');
  assert.deepEqual(breaksOf(r.md), ['changed from 2.0 to 3.0'], 'one break: the two 2.0 reports are one segment');
  assert.doesNotMatch(r.md, /was edited/);
});

// ── Bridge reports ──────────────────────────────────────────────────────────

/** A history candidate for bridgeFor: an earlier report at `commit` and its history entry. */
function candidate({ id, commit: rev = 'r'.repeat(40), clean = true, trend = 'table-break', version = '2.0', general = '65.1%', finishedAt = '2026-10-01T09:00:00.000Z', scores }) {
  const report = { reportId: id, finishedAt, tableVersion: version, revision: { commit: rev, clean }, scores: scores ?? { general: general === null ? null : { rate: { display: general } } } };
  return { report, entry: { reportId: id, revision: rev, finishedAt, tableVersion: version, trend } };
}
const currentAt = ({ general = '52.4%', clean = true, commit: rev = 'r'.repeat(40), scores } = {}) => ({
  tableVersion: '3.0',
  revision: { commit: rev, clean },
  scores: scores ?? { general: general === null ? null : { rate: { display: general } } },
});

scenario('Bridge pair at a table change', (t) => {
  // The figures of the requirement, through the pure function the finish uses.
  assert.deepEqual(bridgeFor(currentAt(), [candidate({ id: 'A' })]), {
    reportId: 'A',
    tableVersions: { from: '2.0', to: '3.0' },
    axes: [{ axis: 'general', from: '65.1%', to: '52.4%', change: -12.7 }],
  });
  // End to end: the same clean revision assessed under 2.0, then 3.0, into one output directory.
  const ctx = setup(t);
  const before = finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z', (d) => pass(find(d, 'pr_templates'), crit('pr_templates'), new Set()));
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  const [from, to] = [before.json.scores.general.rate.display, r.json.scores.general.rate.display];
  assert.notEqual(from, to, 'fixture: the two assessments differ');
  const tenths = (d) => Math.round(Number(d.slice(0, -1)) * 10);
  assert.deepEqual(r.json.bridge, { reportId: before.json.reportId, tableVersions: { from: '2.0', to: '3.0' }, axes: [{ axis: 'general', from, to, change: (tenths(to) - tenths(from)) / 10 }] });
  const figure = `general ${from} → ${to}, ${r.json.bridge.axes[0].change.toFixed(1)} points`;
  assert.deepEqual(breaksOf(r.md), ['changed from 2.0 to 3.0']);
  const md = bridgeOf(r.md);
  assert.ok(md && md.includes(figure) && md.includes('run-to-run variation') && md.includes('2.0 → 3.0') && md.includes(`against report ${before.json.reportId}`), md);
  assert.deepEqual(historyOf(r.html), [['2.0', 'another criteria table']], 'the HTML lists the earlier report as on another table');
  bridgeAfterComparable(t);
});

/**
 * Re-finishing under 3.0: the break is no longer the last step of the history,
 * yet the bridge still stands at the break into this report's table in both renderings.
 */
function bridgeAfterComparable(t) {
  const ctx = setup(t);
  const table3 = tableOf('3.0');
  finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z', (d) => pass(find(d, 'pr_templates'), crit('pr_templates'), new Set()));
  finishOn(ctx, table3, '2026-10-02T08:00:00.000Z');
  const r = finishOn(ctx, table3, '2026-10-03T08:00:00.000Z');
  assert.deepEqual(r.json.earlierReports.map((e) => e.trend), ['table-break', 'comparable'], 'fixture: break, then a comparable report');
  assert.ok(r.json.bridge?.axes?.length, 'fixture: a bridge is recorded');
  const figure = `general ${r.json.bridge.axes[0].from} → ${r.json.bridge.axes[0].to}`;
  const md = bridgeOf(r.md);
  assert.ok(md && md.includes(figure) && md.includes('run-to-run variation'), r.md);
  // The figures sit at the break into this table, before nothing else of the history.
  const lines = r.md.split('\n');
  const at = lines.findIndex((l) => l.includes('The criteria table changed from 2.0 to 3.0'));
  assert.ok(at >= 0 && bridgeOf(lines[at + 1]) === md, r.md);
  // A history-built report: the break two steps back still carries the bridge.
  const built = withBridge({ reportId: 'X-bridge', tableVersions: { from: '0.9', to: TABLE.tableVersion }, axes: [{ axis: 'general', from: '65.1%', to: '52.4%', change: -12.7 }] });
  built.earlierReports.push({ ...built.earlierReports[0], reportId: 'Y', tableVersion: TABLE.tableVersion, tableSha256: built.provenance.table.sha256, comparable: true, trend: 'comparable', finishedAt: '2026-10-01T09:00:00.000Z' });
  assert.ok(bridgeOf(renderMarkdown(built, { table: TABLE })));
}

scenario('Bridge holds the one score, when both reports have it', () => {
  const both = bridgeFor(currentAt(), [candidate({ id: 'A' })]);
  assert.deepEqual(both.axes, [{ axis: 'general', from: '65.1%', to: '52.4%', change: -12.7 }]);
  // A second score either report might carry (as a report of another schema did) is no part of the bridge.
  const extra = { rate: { display: '40.0%' } };
  const withExtra = bridgeFor(currentAt({ scores: { general: { rate: { display: '52.4%' } }, alignment: extra } }), [candidate({ id: 'A', scores: { general: { rate: { display: '65.1%' } }, alignment: extra } })]);
  assert.deepEqual(withExtra.axes, both.axes);
  // Either report unscored: the pair is recorded with no figure, and the Markdown shows none.
  for (const [current, earlier] of [[currentAt({ general: null }), candidate({ id: 'A' })], [currentAt(), candidate({ id: 'A', general: null })], [currentAt({ general: 'n/a' }), candidate({ id: 'A' })]]) {
    const none = bridgeFor(current, [earlier]);
    assert.deepEqual([none.reportId, none.axes], ['A', []]);
    assert.equal(bridgeOf(renderMarkdown(withBridge(none), { table: TABLE })), null);
  }
  // The figure is labelled with the score's name.
  const md = bridgeOf(renderMarkdown(withBridge(both), { table: TABLE }));
  assert.ok(md.includes('general 65.1% → 52.4%, -12.7 points'), md);
});

/** A finished report on the bundled table, with a table-break history entry and `bridge`. */
function withBridge(bridge) {
  const r = asFinished(complete().report);
  r.finishedAt = '2026-10-02T08:00:00.000Z';
  r.earlierReports = [{ reportId: bridge.reportId, revision: null, finishedAt: '2026-10-01T08:00:00.000Z', tableVersion: '0.9', tableSha256: OTHER_HASH, level: 4, rate: '65.1%', comparable: false, trend: 'table-break', unreadable: false }];
  r.bridge = bridge;
  return r;
}

scenario('No bridge across revisions', (t) => {
  assert.equal(bridgeFor(currentAt(), [candidate({ id: 'A', commit: 'a'.repeat(40) })]), null);
  const ctx = setup(t);
  finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  commit(ctx.repo, { 'README.md': '# demo, revised\n' }, 'second');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.earlierReports[0].trend, 'table-break', 'fixture: a table break');
  assert.equal(r.json.bridge, null);
  assert.deepEqual(breaksOf(r.md), ['changed from 2.0 to 3.0'], 'the break is stated');
  assert.equal(bridgeOf(r.md), null, 'and carries no table-change figure');
});

scenario('No bridge from a dirty tree', (t) => {
  assert.equal(bridgeFor(currentAt(), [candidate({ id: 'A', clean: false })]), null);
  const ctx = setup(t);
  const old = finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  writeFileSync(old.paths.json, JSON.stringify({ ...old.json, revision: { ...old.json.revision, clean: false } }));
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.earlierReports[0].trend, 'table-break');
  assert.equal(r.json.bridge, null);
});

scenario('No bridge to a dirty new report', (t) => {
  assert.equal(bridgeFor(currentAt({ clean: false }), [candidate({ id: 'A' })]), null);
  const ctx = setup(t);
  finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  writeFileSync(join(ctx.repo, 'README.md'), '# demo, uncommitted\n');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.revision.clean, false, 'fixture: assessed with uncommitted changes');
  assert.equal(r.json.earlierReports[0].trend, 'table-break');
  assert.equal(r.json.bridge, null);
});

scenario('Several candidates', (t) => {
  const nine = candidate({ id: 'nine', finishedAt: '2026-10-01T09:00:00.000Z' });
  const ten = candidate({ id: 'ten', finishedAt: '2026-10-01T10:00:00.000Z', general: '60.0%' });
  assert.equal(bridgeFor(currentAt(), [nine, ten]).reportId, 'ten');
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  finishOn(ctx, v2, '2026-10-01T09:00:00.000Z');
  const later = finishOn(ctx, v2, '2026-10-01T10:00:00.000Z');
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.equal(r.json.bridge.reportId, later.json.reportId);
});

test('a same-revision, clean, comparable earlier report is no bridge', (t) => {
  assert.equal(bridgeFor(currentAt(), [candidate({ id: 'same-table', trend: 'comparable' })]), null);
  const ctx = setup(t);
  const v2 = tableOf('2.0');
  finishOn(ctx, v2, '2026-10-01T08:00:00.000Z');
  const r = finishOn(ctx, v2, '2026-10-01T09:00:00.000Z');
  assert.equal(r.json.revision.clean, true, 'fixture: a clean tree');
  assert.equal(r.json.bridge, null);
  for (const text of [r.md, textOf(r.html)]) assert.ok(!text.includes('Change between tables'), 'no bridge figure');
});

test('a report edited to lose its bridge, spot-check or outcomes still renders, and says what it lacks', (t) => {
  const ctx = setup(t);
  finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  const v3 = tableOf('3.0');
  const r = finishOn(ctx, v3, '2026-10-02T08:00:00.000Z');
  assert.notEqual(r.json.bridge, null, 'fixture: the report records a bridge');
  assert.ok(r.json.spotCheck && r.json.outcomes, 'fixture: and a spot-check and outcome signals');
  const edited = structuredClone(r.json);
  for (const k of ['bridge', 'spotCheck', 'outcomes']) delete edited[k];
  let html;
  let md;
  assert.doesNotThrow(() => { html = renderHtml(edited, { table: v3 }); md = renderMarkdown(edited, { table: v3 }); });
  assert.equal(bridgeOf(md), null, 'no table-change figure');
  assert.deepEqual(breaksOf(md), ['changed from 2.0 to 3.0'], 'control: the break is still stated');
  // No "Check these by hand" list, empty or otherwise.
  assert.ok(md.includes('This report records no spot-check.'), 'the Markdown states that the report records no spot-check');
  for (const [name, text] of [['markdown', md], ['html', textOf(html)]]) assert.ok(!text.includes('Check these by hand') && !text.includes('No spot-check could be made') && !/nothing flipped/i.test(text), `${name}: no spot-check list`);
  // No signal block, empty or otherwise: a statement in its place.
  const NO_SIGNALS = 'This report records no outcome signals.';
  for (const [name, text] of [['markdown', md], ['html', textOf(html)]]) {
    assert.ok(text.includes(NO_SIGNALS), `${name} states that the report records no outcome signals`);
    assert.ok(!/not checked \(forge|agent-authored pull requests merged/i.test(text), `${name}: no signal block`);
  }
});

test('a bridge the draft carries is replaced by the computed one', (t) => {
  const ctx = setup(t);
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-01T08:00:00.000Z', (d) => { d.bridge = { reportId: 'x', tableVersions: { from: '1.0', to: '3.0' }, axes: [{ axis: 'general', from: '1.0%', to: '99.0%', change: 98 }] }; });
  assert.equal(r.json.bridge, null);
});

test('values a bridge copies from an earlier report reach no written file as a secret or local path', (t) => {
  const ctx = setup(t);
  const old = finishOn(ctx, tableOf('2.0'), '2026-10-01T08:00:00.000Z');
  const secret = 'ghp_' + 'B'.repeat(36);
  writeFileSync(old.paths.json, JSON.stringify({ ...old.json, reportId: `${ctx.repo} ${secret}`, tableVersion: `2.0 ${secret}` }));
  const r = finishOn(ctx, tableOf('3.0'), '2026-10-02T08:00:00.000Z');
  assert.notEqual(r.json.bridge, null, 'fixture: a bridge is recorded');
  for (const text of [readFileSync(r.paths.json, 'utf8'), r.md, r.html]) {
    assert.ok(!text.includes(ctx.repo), 'no checkout path');
    assert.ok(!text.includes(secret), 'no secret');
  }
});
