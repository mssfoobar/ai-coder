// Proposals: an application-scope proposal lists in `moves` the applications it
// is expected to move, the helper computes `reach` and the order, a summary
// states no count, and a `document` proposal is labelled.
//
// The worked cases use one in-memory repository of 20 applications with code and
// one image with none. Each criterion a test names FAILs on the first applications
// of the list: lint_format on 9, cyclomatic_complexity on 14, test_isolation on 16.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finishReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { statesCount } from '../../skills/agent-readiness/scripts/lib/proposals.mjs';
import { complete, crit, decode, elementAt, elementsOf, errorsOf, fail, find, rescore, scenario, skip, textOf } from './helpers.mjs';

const DECLARED_SYSTEMS = new Set(['forge', 'tracker']);
const APPS = Array.from({ length: 20 }, (_, i) => `apps/a${String(i + 1).padStart(2, '0')}`);
const NO_CODE = 'deploy/images/runner';
const FAILING = { lint_format: 9, cyclomatic_complexity: 14, test_isolation: 16 };

/** The applications that FAIL `criterion` in the fixture. */
const failingIn = (criterion) => APPS.slice(0, FAILING[criterion]);

/** Of the 14 that FAIL cyclomatic_complexity, the 8 one shared configuration covers. */
const SHARED_CONFIG = failingIn('cyclomatic_complexity').slice(0, 8);

/** The fixture's tree: one build file per application, and code where the application has some. */
function fixtureFiles() {
  const files = { 'README.md': '# demo', [`${NO_CODE}/Dockerfile`]: 'FROM scratch' };
  for (const dir of APPS) Object.assign(files, { [`${dir}/Dockerfile`]: 'FROM scratch', [`${dir}/main.go`]: 'package main' });
  return files;
}

/** A valid report on the fixture's inventory with its FAILs on `criteria`. */
function fixture(criteria = []) {
  const ctx = complete({ files: fixtureFiles() });
  for (const id of criteria) for (const app of failingIn(id)) fail(find(ctx.report, id, app), crit(id), DECLARED_SYSTEMS);
  return rescore(ctx);
}

/** A proposal; `moves` is left out for a repository-scope one. */
const proposal = (criterion, moves, extra = {}) => ({
  criterion,
  ...(moves === undefined ? {} : { moves }),
  kind: 'document',
  summary: `Improve ${criterion}`,
  acceptance: 'the criterion passes',
  effort: 'small',
  requiresReview: false,
  riskTrigger: 'none',
  ...extra,
});

/** Finish the context's draft into a fresh output directory; the written report and both renderings, or the errors. */
function finish(t, ctx) {
  const out = mkdtempSync(join(tmpdir(), 'readiness-proposals-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const result = finishReport({ draft: ctx.report, table: ctx.table, tree: ctx.tree, outDir: out, now: () => new Date('2026-10-15T08:00:00.000Z') });
  if (!result.ok) return result;
  return { ...result, json: JSON.parse(readFileSync(result.paths.json, 'utf8')), md: decode(readFileSync(result.paths.md, 'utf8')), html: readFileSync(result.paths.html, 'utf8') };
}

const finished = (t, ctx) => {
  const r = finish(t, ctx);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r;
};

/** Each proposal's Markdown line, in order. */
const mdProposals = (md) => md.slice(md.indexOf('## Proposals')).split('\n').filter((l) => l.startsWith('- '));
/** The visible text of each proposal the HTML shows on a criterion's to-do item, in order. */
function htmlProposals(html, criterion) {
  const at = html.indexOf(`<a href="#c-${criterion}">`);
  assert.ok(at > html.indexOf('<h2 id="score">') && at < html.indexOf('<h2 id="results">'), `a to-do item for ${criterion}`);
  return elementsOf(elementAt(html, html.lastIndexOf('<li>', at)), '<p').filter((p) => p.startsWith('<p><b>Proposed:</b>')).map((p) => textOf(p).replace(/\s+/g, ' '));
}

// ── Proposal reach ──────────────────────────────────────────────────────────

scenario('Reach counted by the helper', (t) => {
  const ctx = fixture(['lint_format']);
  const moves = failingIn('lint_format');
  assert.equal(moves.length, 9, 'fixture: 9 applications FAIL lint_format');
  ctx.report.proposals = [proposal('lint_format', moves)];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals[0].reach, { entries: 9, applications: { moved: 9, failing: 9 } });
  assert.ok(mdProposals(r.md)[0].includes('9 of 9 failing applications'), 'markdown shows the reach');
  assert.deepEqual(htmlProposals(r.html, 'lint_format').map((p) => p.includes('Moves 9 of 9 failing applications')), [true], 'html shows the reach, on the criterion\'s to-do item');
});

scenario('Application that did not fail', () => {
  const ctx = fixture(['lint_format']);
  const failing = failingIn('lint_format');
  const passing = ctx.report.verdicts.find((v) => v.criterion === 'lint_format' && v.result === 'PASS').app;
  assert.ok(passing, 'fixture: an application passes lint_format');
  ctx.report.proposals = [proposal('lint_format', [failing[0], passing])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves\[1\]/, 'a PASS is rejected');

  // A skip: schema_migrations has a does-not-apply skip.
  fail(find(ctx.report, 'schema_migrations', APPS[0]), crit('schema_migrations'), DECLARED_SYSTEMS);
  skip(find(ctx.report, 'schema_migrations', APPS[1]), crit('schema_migrations'));
  rescore(ctx);
  ctx.report.proposals = [proposal('schema_migrations', [APPS[0], APPS[1]])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves\[1\]/, 'a skip is rejected');

  // An application that is not selected (no code) has no entry to move.
  assert.equal(ctx.report.inventory.find((a) => a.id === NO_CODE).selection, 'not-selected', 'fixture');
  ctx.report.proposals = [proposal('lint_format', [NO_CODE])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves\[0\]/, 'an application not selected is rejected');

  ctx.report.proposals = [proposal('lint_format', failing)];
  assert.equal(errorsOf(ctx), '', 'control: every failing application validates');
});

scenario('Empty or repeated moves', () => {
  const ctx = fixture(['lint_format']);
  const [a, b] = failingIn('lint_format');
  ctx.report.proposals = [proposal('lint_format', [])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves/, 'empty moves');
  ctx.report.proposals = [proposal('lint_format', [a, b, a])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves\[2\]/, 'an application listed twice');
  ctx.report.proposals = [proposal('lint_format')];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves/, 'an application-scope proposal without moves');
});

scenario('Repository-scope proposal', (t) => {
  const ctx = fixture();
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'), DECLARED_SYSTEMS);
  rescore(ctx);
  ctx.report.proposals = [proposal('pr_templates')];
  assert.equal(errorsOf(ctx), '');
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals[0].reach, { entries: 1, applications: null });
  assert.ok(!mdProposals(r.md)[0].includes('failing applications'), 'no application count in the Markdown');
  const shown = htmlProposals(r.html, 'pr_templates');
  assert.ok(shown.length === 1 && shown[0].includes("Moves the repository's entry") && !shown[0].includes('failing applications'), `no application count in the HTML: ${shown.join(' | ')}`);
  ctx.report.proposals = [proposal('pr_templates', [APPS[0]])];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves/, 'a repository-scope proposal carrying moves is rejected');
});

scenario('Legacy app field refused', (t) => {
  const ctx = fixture(['lint_format']);
  const [first, ...rest] = failingIn('lint_format');
  ctx.report.proposals = [proposal('lint_format', [first, ...rest]), proposal('lint_format', [first], { app: first })];
  const r = finish(t, ctx);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /proposals\[1\]\.app/);
  assert.ok(!r.errors.join('\n').includes(first), 'the error names the field, not the value');
});

scenario('Reach stated by the assessor', (t) => {
  const ctx = fixture(['lint_format']);
  ctx.report.proposals = [proposal('lint_format', failingIn('lint_format'), { reach: { entries: 10, applications: { moved: 10, failing: 10 } } })];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals[0].reach, { entries: 9, applications: { moved: 9, failing: 9 } });
});

// ── Proposal summaries state no counts ──────────────────────────────────────

scenario('The miscount case', (t) => {
  // The assessor wrote 10; 9 applications fail.
  const stated = { summary: 'Document the naming conventions in AGENTS.md for the 10 failing applications' };
  const ctx = fixture(['lint_format', 'test_isolation']);
  ctx.report.proposals = [proposal('test_isolation', failingIn('test_isolation')), proposal('lint_format', failingIn('lint_format'), { summary: stated.summary })];
  const errors = errorsOf(ctx);
  assert.match(errors, /proposals\[1\]\.summary/);
  assert.doesNotMatch(errors, /proposals\[0\]/);
  ctx.report.proposals[1].summary = stated.summary.replace(' for the 10 failing applications', '');
  const r = finished(t, ctx);
  const line = mdProposals(r.md).find((l) => l.startsWith('- lint_format'));
  assert.ok(line.includes('9 of 9 failing applications') && !line.includes('10 failing'), `markdown: ${line}`);
  const shown = htmlProposals(r.html, 'lint_format');
  assert.ok(shown.length === 1 && shown[0].includes('9 of 9 failing applications') && !shown[0].includes('10 failing'), `html shows the computed reach: ${shown.join(' | ')}`);
});

scenario('Number words and near misses', () => {
  for (const s of ['for all sixteen failing services', 'in two modules']) assert.equal(statesCount(s), true, s);
  for (const s of ['Go 1.22 services', 'add 3 linters to every application']) assert.equal(statesCount(s), false, s);
  // Through validation, too.
  const ctx = fixture(['lint_format']);
  const moves = failingIn('lint_format');
  for (const [summary, rejected] of [['for all sixteen failing services', true], ['in two modules', true], ['Go 1.22 services', false], ['add 3 linters to every application', false]]) {
    ctx.report.proposals = [proposal('lint_format', moves, { summary })];
    assert.equal(/proposals\[0\]\.summary/.test(errorsOf(ctx)), rejected, summary);
  }
});

test('the count rule: a number is digits without an inner dot or a word from one to twenty, and the unit follows within two words', () => {
  for (const s of ['10 failing applications', 'the 10. apps', 'Twenty criteria', 'one service', 'every 3 Go services', '12 modules.', '(4 apps)', 'fixes 2 criteria']) assert.equal(statesCount(s), true, s);
  for (const s of ['ten-odd services', '1.22 services', 'Go 1.22. services', 'twenty-one services', 'applications: 10', 'add 3 linters to every application', 'tenth application', 'zero services', 'one of the apps', 'add 3 new Go services', 'cover two more Go services']) assert.equal(statesCount(s), false, s);
});

test('the count rule finds a number as a run of digits and dots inside a word, not only as a whole word', () => {
  // The spec's number is a maximal run of digits and dots in the text, so a count
  // glued to other characters, such as the reach fraction the renderers print, is one.
  for (const s of ['moves 9/9 failing applications', 'fixes 10-12 services', 'in 2–3 modules', 'across 3,000 services', 'the 10x applications', 'for all 16/16 services', '21st service']) assert.equal(statesCount(s), true, s);
  for (const s of ['Go1.22 services', 'v1.22. services', 'applications: 9/9', 'Go 1.22.3 services']) assert.equal(statesCount(s), false, s);
});

// ── Proposal ranking and kind ───────────────────────────────────────────────

scenario('Ranked by effect, not cheapness', (t) => {
  const ctx = fixture(['cyclomatic_complexity']);
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'), DECLARED_SYSTEMS);
  rescore(ctx);
  ctx.report.proposals = [proposal('pr_templates', undefined, { effort: 'small' }), proposal('cyclomatic_complexity', SHARED_CONFIG, { effort: 'medium', kind: 'practice' })];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals.map((p) => p.criterion), ['cyclomatic_complexity', 'pr_templates']);
});

scenario('A wider document ranks first and is labelled', (t) => {
  assert.equal(SHARED_CONFIG.length, 8, 'fixture: 8 failing applications share the configuration');
  assert.equal(failingIn('test_isolation').length, 16, 'fixture: 16 applications FAIL test_isolation');
  const ctx = fixture(['cyclomatic_complexity', 'test_isolation']);
  ctx.report.proposals = [
    proposal('cyclomatic_complexity', SHARED_CONFIG, { kind: 'practice', effort: 'medium', summary: 'Set a complexity limit in the shared linter configuration.' }),
    proposal('test_isolation', failingIn('test_isolation'), { kind: 'document', effort: 'small', summary: 'Describe test isolation in the root AGENTS.md.' }),
  ];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals.map((p) => p.criterion), ['test_isolation', 'cyclomatic_complexity']);
  // The reach's denominator is every application failing the criterion, not the ones moved.
  assert.equal(failingIn('cyclomatic_complexity').length, 14, 'fixture: 14 applications FAIL cyclomatic_complexity');
  assert.deepEqual(r.json.proposals.map((p) => p.reach), [{ entries: 16, applications: { moved: 16, failing: 16 } }, { entries: 8, applications: { moved: 8, failing: 14 } }]);
  const md = mdProposals(r.md);
  // The HTML shows each proposal on its criterion's to-do item: [the wider document, the narrower practice].
  const html = [htmlProposals(r.html, 'test_isolation'), htmlProposals(r.html, 'cyclomatic_complexity')].map((list) => { assert.equal(list.length, 1); return list[0]; });
  assert.ok(md[1].includes('8 of 14 failing applications'), `markdown: ${md[1]}`);
  assert.ok(html[1].includes('8 of 14 failing applications'), `html: ${html[1]}`);
  assert.ok(md[0].includes('Document only') && !md[1].includes('Document only'), `markdown: ${md.join(' | ')}`);
  assert.ok(html[0].includes('Document only') && !html[1].includes('Document only'), `html: ${html.join(' | ')}`);
});

scenario('Entries, then effort', (t) => {
  const ctx = fixture(['lint_format', 'test_isolation']);
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'), DECLARED_SYSTEMS);
  fail(find(ctx.report, 'ownership_documented'), crit('ownership_documented'), DECLARED_SYSTEMS);
  rescore(ctx);
  const [n, l] = [failingIn('lint_format'), failingIn('test_isolation')];
  ctx.report.proposals = [
    proposal('pr_templates', undefined, { kind: 'practice', effort: 'medium' }),
    proposal('ownership_documented', undefined, { kind: 'document', effort: 'small' }),
    proposal('lint_format', n.slice(0, 3), { kind: 'practice', effort: 'large' }),
    proposal('test_isolation', l.slice(0, 5), { kind: 'practice', effort: 'small' }),
  ];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals.map((p) => [p.kind, p.effort, p.reach.entries]), [['practice', 'small', 5], ['practice', 'large', 3], ['document', 'small', 1], ['practice', 'medium', 1]]);
});

test('proposals moving as many entries with the same effort keep table order, then application', (t) => {
  const ctx = fixture(['lint_format', 'test_isolation']);
  const [n, l] = [failingIn('lint_format'), failingIn('test_isolation')];
  const order = ctx.table.criteria.map((c) => c.id);
  assert.ok(order.indexOf('test_isolation') !== order.indexOf('lint_format'), 'fixture');
  const [first, second] = order.indexOf('test_isolation') < order.indexOf('lint_format') ? ['test_isolation', 'lint_format'] : ['lint_format', 'test_isolation'];
  const movesOf = { lint_format: n, test_isolation: l };
  ctx.report.proposals = [
    proposal(second, [movesOf[second][1]]),
    proposal(first, [movesOf[first][1]]),
    proposal(first, [movesOf[first][0]]),
  ];
  const r = finished(t, ctx);
  assert.deepEqual(r.json.proposals.map((p) => [p.criterion, p.moves[0]]), [[first, movesOf[first][0]], [first, movesOf[first][1]], [second, movesOf[second][1]]]);
});

scenario('Document-only proposals are labelled', (t) => {
  const ctx = fixture(['lint_format', 'test_isolation']);
  ctx.report.proposals = [proposal('test_isolation', failingIn('test_isolation'), { kind: 'document' }), proposal('lint_format', failingIn('lint_format'), { kind: 'practice' })];
  const r = finished(t, ctx);
  const md = mdProposals(r.md);
  const html = [htmlProposals(r.html, 'test_isolation'), htmlProposals(r.html, 'lint_format')].flat();
  assert.deepEqual(md.map((l) => l.includes('Document only')), [true, false], `markdown: ${md.join(' | ')}`);
  assert.deepEqual(html.map((l) => l.includes('Document only')), [true, false], `html: ${html.join(' | ')}`);
  assert.equal(r.md.split('Document only').length - 1, 1, 'markdown: the label once');
  assert.equal(textOf(r.html).split('Document only').length - 1, 1, 'html: the label once, as visible text');
});

scenario('Kind missing or unknown', () => {
  const ctx = fixture(['lint_format']);
  const moves = failingIn('lint_format');
  const missing = proposal('lint_format', moves);
  delete missing.kind;
  ctx.report.proposals = [missing];
  assert.match(errorsOf(ctx), /proposals\[0\]\.kind/);
  ctx.report.proposals = [proposal('lint_format', moves, { kind: 'config' })];
  assert.match(errorsOf(ctx), /proposals\[0\]\.kind/);
  ctx.report.proposals = [proposal('lint_format', moves, { kind: 'practice' })];
  assert.equal(errorsOf(ctx), '', 'control');
});

test('each proposal is shown on its own criterion\'s to-do item, and two for one criterion are both shown', (t) => {
  const ctx = fixture(['lint_format', 'test_isolation']);
  const moves = failingIn('lint_format');
  ctx.report.proposals = [
    proposal('lint_format', moves.slice(0, 4), { summary: 'Add a linter to the Go services' }),
    proposal('lint_format', moves.slice(4), { summary: 'Add a linter to the rest', kind: 'practice' }),
    proposal('test_isolation', failingIn('test_isolation'), { summary: 'Give each test its own database' }),
  ];
  const r = finished(t, ctx);
  const lint = htmlProposals(r.html, 'lint_format');
  assert.deepEqual(lint.map((p) => /Proposed: (.*?) (?:\(Document only\) )?Done when:/.exec(p)[1]), ['Add a linter to the rest', 'Add a linter to the Go services'], 'in the report\'s order: the wider first');
  assert.ok(lint[0].includes('Moves 5 of 9 failing applications') && lint[1].includes('Moves 4 of 9 failing applications'), lint.join(' | '));
  const isolation = htmlProposals(r.html, 'test_isolation');
  assert.equal(isolation.length, 1);
  assert.ok(isolation[0].includes('Give each test its own database') && !isolation[0].includes('linter'), isolation[0]);
  assert.equal((r.html.match(/<b>Proposed:<\/b>/g) ?? []).length, 3, 'every proposal once');
});
