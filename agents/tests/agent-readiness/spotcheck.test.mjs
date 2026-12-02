// The spot-check of flipped verdicts (spec: openspec/changes/
// evolve-agentic-readiness-criteria, *Spot-check of flipped verdicts*): every
// entry whose change since the base report can raise a score, with the
// applications removed or added since that base, listed for a person to check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLE, checkTable, finishReport, renderHtml, renderMarkdown } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { spotCheckFor } from '../../skills/agent-readiness/scripts/lib/spotcheck.mjs';
import { commit, committedRepo, crit, decode, elementAt, fail, find, pass, reportFor, scenario, skip, textOf } from './helpers.mjs';

const FILES = {
  'README.md': '# demo\n',
  'svc/Dockerfile': 'FROM scratch\n',
  'svc/go.mod': 'module svc\n',
  'svc/main.go': 'package main\n',
  'web/Dockerfile': 'FROM scratch\n',
  'web/package.json': '{"name":"web"}\n',
  'web/src/a.ts': 'export {}\n',
};
const NONE = new Set();

function setup(t, files = FILES) {
  const repo = committedRepo(files);
  const out = mkdtempSync(join(tmpdir(), 'readiness-spot-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  return { repo, out };
}

/** A new commit, so the next report is of another revision. */
const advance = (ctx, n = 1) => commit(ctx.repo, { 'CHANGELOG.md': `change ${n}\n` }, `change ${n}`);

/** Finish a draft of the checkout at `iso`; `edit` changes the draft first. */
function finishAt(ctx, iso, edit = () => {}, table = TABLE) {
  const { report, tree } = reportFor(ctx.repo);
  report.tableVersion = table.tableVersion;
  edit(report, tree);
  const result = finishReport({ draft: report, table, tree, outDir: ctx.out, repoRoot: ctx.repo, now: () => new Date(iso) });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return { ...result, json: JSON.parse(readFileSync(result.paths.json, 'utf8')), md: decode(readFileSync(result.paths.md, 'utf8')), html: readFileSync(result.paths.html, 'utf8') };
}

const v = (r, criterion, app = null) => find(r, criterion, app);
const passIt = (r, criterion, app = null) => pass(v(r, criterion, app), crit(criterion), NONE);
const failIt = (r, criterion, app = null) => fail(v(r, criterion, app), crit(criterion), NONE);
const listed = (spot) => spot.entries.map((e) => [e.criterion, e.app, e.from, e.to]);
/** The "Check these by hand" section of each rendering, as text. */
const mdSection = (md) => { const s = md.slice(md.indexOf('## Check these by hand')); return s.slice(0, s.indexOf('\n## ', 3) < 0 ? undefined : s.indexOf('\n## ', 3)); };
const htmlSection = (html) => { const at = html.indexOf('<h2 id="check-by-hand">'); assert.ok(at > 0, 'the HTML has a Check these by hand section'); const next = html.indexOf('<h2 ', at + 1); return textOf(html.slice(at, next < 0 ? html.indexOf('</main>') : next)).replace(/\s+/g, ' '); };

/** Criteria the default draft FAILs, in table order. */
const failingByDefault = (draft) => draft.verdicts.filter((x) => x.result === 'FAIL' && crit(x.criterion).disjuncts.some((d) => d.where !== 'hosted'));

// ── listing ─────────────────────────────────────────────────────────────────

scenario('Few flips are all listed', (t) => {
  const ctx = setup(t);
  const base = finishAt(ctx, '2026-10-01T08:00:00.000Z', (r) => passIt(r, 'agents_md'));
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    passIt(d, 'pr_templates');
    passIt(d, 'lint_format', 'svc');
    passIt(d, 'lint_format', 'web');
  });
  assert.deepEqual(listed(r.json.spotCheck), [['pr_templates', null, 'FAIL', 'PASS'], ['lint_format', 'svc', 'FAIL', 'PASS'], ['lint_format', 'web', 'FAIL', 'PASS']].sort((a, b) => TABLE.criteria.findIndex((c) => c.id === a[0]) - TABLE.criteria.findIndex((c) => c.id === b[0]) || String(a[1]).localeCompare(String(b[1]))));
  assert.ok(!r.json.spotCheck.entries.some((e) => e.criterion === 'agents_md'), 'PASS to FAIL is not listed');
  assert.deepEqual(r.json.spotCheck.base, { reportId: base.json.reportId, revision: base.json.revision.commit, finishedAt: base.json.finishedAt });
  for (const [name, text] of [['markdown', mdSection(r.md)], ['html', htmlSection(r.html)]]) {
    for (const s of [base.json.reportId, base.json.revision.commit, base.json.finishedAt]) assert.ok(text.includes(s), `${name} shows the base's ${s}`);
  }
});

scenario('Many flips are all listed', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z');
  advance(ctx);
  let flipped;
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    flipped = failingByDefault(d).filter((x) => x.app !== null).slice(0, 8);
    assert.equal(flipped.length, 8, 'fixture: eight application entries FAIL');
    for (const x of flipped) passIt(d, x.criterion, x.app);
  });
  const order = (e) => [TABLE.criteria.findIndex((c) => c.id === e.criterion), e.app];
  const expected = flipped.map((x) => ({ criterion: x.criterion, app: x.app })).sort((a, b) => order(a)[0] - order(b)[0] || Buffer.compare(Buffer.from(a.app), Buffer.from(b.app)));
  assert.deepEqual(r.json.spotCheck.entries.map((e) => ({ criterion: e.criterion, app: e.app })), expected);
});

scenario('Application added since the base', (t) => {
  const ctx = setup(t);
  const base = finishAt(ctx, '2026-10-01T08:00:00.000Z');
  commit(ctx.repo, { 'api/Dockerfile': 'FROM scratch\n', 'api/main.py': 'print(1)\n' }, 'add api');
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    passIt(d, 'lint_format', 'svc');
    passIt(d, 'lint_format', 'web');
  });
  assert.deepEqual(r.json.changes, [], 'not comparable: the selected applications differ');
  assert.equal(r.json.earlierReports[0].comparable, false, 'fixture');
  assert.deepEqual(listed(r.json.spotCheck), [['lint_format', 'svc', 'FAIL', 'PASS'], ['lint_format', 'web', 'FAIL', 'PASS']]);
  assert.deepEqual([r.json.spotCheck.addedApplications, r.json.spotCheck.removedApplications], [['api'], []]);
  assert.equal(r.json.spotCheck.base.reportId, base.json.reportId);
});

scenario('Repository-scope flip is listed', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z');
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => passIt(d, 'pr_templates'));
  assert.deepEqual(listed(r.json.spotCheck), [['pr_templates', null, 'FAIL', 'PASS']]);
  assert.match(mdSection(r.md), /^- pr_templates \(repository\): FAIL → PASS/m);
  assert.match(htmlSection(r.html), /pr_templates \(repository\): FAIL → PASS/);
});

scenario('Failing application renamed since the base', (t) => {
  const ctx = setup(t, { ...FILES, 'modules/x/service/Dockerfile': 'FROM scratch\n', 'modules/x/service/main.go': 'package main\n' });
  const base = finishAt(ctx, '2026-10-01T08:00:00.000Z');
  assert.ok(base.json.verdicts.filter((x) => x.app === 'modules/x/service' && x.result === 'FAIL').length >= 8, 'fixture: the application FAILs eight criteria or more');
  execFileSync('git', ['mv', 'modules/x/service', 'modules/x/svc'], { cwd: ctx.repo });
  commit(ctx.repo, {}, 'rename');
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z');
  const spot = r.json.spotCheck;
  assert.deepEqual([spot.removedApplications, spot.addedApplications], [['modules/x/service'], ['modules/x/svc']]);
  assert.ok(!spot.entries.some((e) => e.app === 'modules/x/service' || e.app === 'modules/x/svc'), 'neither application has listed flips');
  for (const [name, text] of [['markdown', mdSection(r.md)], ['html', htmlSection(r.html)]]) {
    assert.match(text, /Removed since the base:? modules\/x\/service/, `${name}: removed`);
    assert.match(text, /Added since the base:? modules\/x\/svc/, `${name}: added`);
  }
});

// ── the base ────────────────────────────────────────────────────────────────

const NO_TABLE = 'No spot-check could be made: no earlier report on this table exists.';
const SAME_REVISION = 'No spot-check could be made: every earlier report on this table is of the same revision.';

scenario('No earlier report on this table', (t) => {
  const ctx = setup(t);
  const first = finishAt(ctx, '2026-10-01T08:00:00.000Z');
  const NO_BASE = { base: null, noBase: 'no-earlier-report', entries: [], removedApplications: [], addedApplications: [] };
  assert.deepEqual(first.json.spotCheck, NO_BASE, 'no earlier report at all');
  // Every earlier report on another table: the bundled table under another version.
  const other = structuredClone(TABLE);
  other.tableVersion = '3.0';
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', () => {}, checkTable(other));
  assert.deepEqual(r.json.spotCheck, NO_BASE, 'every earlier report on another table');
  for (const [name, text] of [['markdown', r.md], ['html', textOf(r.html)]]) {
    assert.ok(text.includes(NO_TABLE), `${name} says why no spot-check could be made`);
    assert.ok(!/nothing flipped/i.test(text), `${name}: never "nothing flipped"`);
  }
});

scenario('Re-finishing gives the same list', (t) => {
  const ctx = setup(t);
  const r1 = finishAt(ctx, '2026-10-01T08:00:00.000Z');
  advance(ctx);
  const edit = (d) => passIt(d, 'pr_templates');
  const a = finishAt(ctx, '2026-10-02T08:00:00.000Z', edit);
  const b = finishAt(ctx, '2026-10-02T09:00:00.000Z', edit);
  assert.notEqual(a.json.reportId, b.json.reportId, 'fixture: two reports');
  assert.deepEqual(b.json.spotCheck, a.json.spotCheck);
  assert.equal(b.json.spotCheck.base.reportId, r1.json.reportId, 'the first finish of R2 is not the base');
  assert.deepEqual(listed(b.json.spotCheck), [['pr_templates', null, 'FAIL', 'PASS']]);
});

scenario('Only same-revision reports', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z');
  const r = finishAt(ctx, '2026-10-01T09:00:00.000Z', (d) => passIt(d, 'pr_templates'));
  assert.deepEqual(r.json.spotCheck, { base: null, noBase: 'same-revision', entries: [], removedApplications: [], addedApplications: [] });
  for (const [name, text] of [['markdown', r.md], ['html', textOf(r.html)]]) assert.ok(text.includes(SAME_REVISION), `${name} says why no spot-check could be made`);
});

// The base, chosen among synthetic finished reports (oldest first), as spotCheckFor reads them.
const HASH = 'a'.repeat(64);
function synthetic({ id, at, commit = 'c'.repeat(40), repo = 'sha256:one', version = TABLE.tableVersion, hash = HASH, verdicts }) {
  return {
    reportId: id,
    finishedAt: at,
    tableVersion: version,
    provenance: { table: { sha256: hash } },
    repository: { id: repo },
    revision: { commit },
    audit: { roots: ['.'], exclusions: [], hosted: [], verification: null },
    inventory: [{ id: 'svc', selection: 'selected' }, { id: 'web', selection: 'selected' }],
    verdicts: verdicts ?? [{ criterion: 'pr_templates', app: null, result: 'FAIL' }],
  };
}
const current = (verdicts) => synthetic({ id: 'now', at: '2026-10-02T12:00:00.000Z', commit: 'd'.repeat(40), verdicts: verdicts ?? [{ criterion: 'pr_templates', app: null, result: 'PASS', summary: 's' }] });

test('an earlier report on the same table version but another table hash is not the base', () => {
  const spot = spotCheckFor(current(), [synthetic({ id: 'edited', at: '2026-10-01T08:00:00.000Z', hash: 'b'.repeat(64) })], TABLE);
  assert.equal(spot.noBase, 'no-earlier-report');
  const hashless = synthetic({ id: 'hashless', at: '2026-10-01T08:00:00.000Z', hash: null });
  assert.equal(spotCheckFor(current(), [hashless], TABLE).base.reportId, 'hashless', 'a report with no hash is compared on its version alone');
});

test('an earlier report with no table hash on another table version is not the base', () => {
  // A report that records no hash is judged on its version alone, which keeps one on an earlier table from being the base.
  const legacy = synthetic({ id: 'legacy', at: '2026-10-01T08:00:00.000Z', commit: '1'.repeat(40), version: '0.9', hash: null });
  assert.notEqual(TABLE.tableVersion, '0.9', 'fixture: the current table is not 0.9');
  assert.equal(spotCheckFor(current(), [legacy], TABLE).noBase, 'no-earlier-report');
});

test('another repository\'s report is not the base', () => {
  const spot = spotCheckFor(current(), [synthetic({ id: 'other-repo', at: '2026-10-01T08:00:00.000Z', repo: 'sha256:two' })], TABLE);
  assert.equal(spot.noBase, 'no-earlier-report');
});

test('the base is the most recently finished earlier report at another revision', () => {
  const r1 = synthetic({ id: 'R1', at: '2026-10-01T09:00:00.000Z', commit: '1'.repeat(40) });
  const r2 = synthetic({ id: 'R2', at: '2026-10-01T10:00:00.000Z', commit: '2'.repeat(40) });
  assert.equal(spotCheckFor(current(), [r1, r2], TABLE).base.reportId, 'R2');
});

test('a listed PASS shows only its holding disjuncts', () => {
  const now = current([{ criterion: 'agents_md', app: null, result: 'PASS', summary: 's', disjuncts: [{ id: 'agents_md.d1', holds: true, found: 'AGENTS.md' }, { id: 'agents_md.d2', holds: false, found: 'none' }] }]);
  const spot = spotCheckFor(now, [synthetic({ id: 'B', at: '2026-10-01T08:00:00.000Z', verdicts: [{ criterion: 'agents_md', app: null, result: 'FAIL' }] })], TABLE);
  assert.deepEqual(spot.entries[0].holding, [{ id: 'agents_md.d1', found: 'AGENTS.md' }]);
});

test('flips of one criterion come out in table order, the repository first, then by application in byte order', () => {
  const failing = [{ criterion: 'lint_format', app: 'web', result: 'FAIL' }, { criterion: 'lint_format', app: 'svc', result: 'FAIL' }, { criterion: 'pr_templates', app: null, result: 'FAIL' }];
  const passing = [{ criterion: 'lint_format', app: 'web', result: 'PASS', summary: 's' }, { criterion: 'lint_format', app: 'svc', result: 'PASS', summary: 's' }, { criterion: 'pr_templates', app: null, result: 'PASS', summary: 's' }];
  const spot = spotCheckFor(current(passing), [synthetic({ id: 'B', at: '2026-10-01T08:00:00.000Z', verdicts: failing })], TABLE);
  const idx = (c) => TABLE.criteria.findIndex((x) => x.id === c);
  const expected = [['pr_templates', null], ['lint_format', 'svc'], ['lint_format', 'web']].sort((a, b) => idx(a[0]) - idx(b[0]) || (a[1] === null ? -1 : b[1] === null ? 1 : a[1] < b[1] ? -1 : 1));
  assert.deepEqual(spot.entries.map((e) => [e.criterion, e.app]), expected);
});

// ── which moves ─────────────────────────────────────────────────────────────

scenario('Moves into a does-not-apply skip are spot-checked', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z', (d) => {
    failIt(d, 'integration_tests_exist', 'svc');
    assert.equal(v(d, 'agent_sandboxing').skip?.kind, 'unreachability', 'fixture: an unreachability skip');
    assert.equal(v(d, 'schema_migrations', 'web').skip?.kind, 'does-not-apply', 'fixture: a does-not-apply skip');
  });
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    v(d, 'integration_tests_exist', 'svc').summary = 'all of svc sits in one directory';
    passIt(d, 'agent_sandboxing');
    passIt(d, 'schema_migrations', 'web');
  });
  const spot = r.json.spotCheck;
  const at = (criterion) => spot.entries.find((e) => e.criterion === criterion);
  assert.deepEqual(listed(spot).map((e) => e.slice(0, 2)).sort(), [['agent_sandboxing', null], ['integration_tests_exist', 'svc'], ['schema_migrations', 'web']]);
  assert.deepEqual([at('integration_tests_exist').from, at('integration_tests_exist').to], ['FAIL', 'SKIP (does-not-apply)']);
  assert.deepEqual([at('agent_sandboxing').from, at('agent_sandboxing').to], ['SKIP (unreachability)', 'PASS']);
  assert.deepEqual([at('schema_migrations').from, at('schema_migrations').to], ['SKIP (does-not-apply)', 'PASS']);
  assert.equal(at('integration_tests_exist').skipCondition, crit('integration_tests_exist').skip.condition);
  assert.equal(at('integration_tests_exist').summary, 'all of svc sits in one directory');
});

scenario('Moves that cannot raise a score are not spot-checked', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z', (d) => {
    failIt(d, 'agent_sandboxing');
    passIt(d, 'schema_migrations', 'web');
  });
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    assert.equal(v(d, 'agent_sandboxing').skip?.kind, 'unreachability', 'fixture: FAIL to an unreachability skip');
    assert.equal(v(d, 'schema_migrations', 'web').skip?.kind, 'does-not-apply', 'fixture: PASS to a does-not-apply skip');
    failIt(d, 'integration_tests_exist', 'svc');
  });
  assert.deepEqual(r.json.spotCheck.entries, []);
  assert.notEqual(r.json.spotCheck.base, null, 'a base was found');
});

scenario('Spot-check stated by the assessor', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z');
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    passIt(d, 'pr_templates');
    d.spotCheck = { base: null, noBase: 'no-earlier-report', entries: [{ criterion: 'agents_md', app: null, from: 'FAIL', to: 'PASS', summary: 'x', holding: [], skipCondition: null }], removedApplications: [], addedApplications: [] };
  });
  assert.deepEqual(listed(r.json.spotCheck), [['pr_templates', null, 'FAIL', 'PASS']]);
  assert.notEqual(r.json.spotCheck.base, null);
});

scenario('Shown to the reader', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z', (d) => failIt(d, 'integration_tests_exist', 'svc'));
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => {
    passIt(d, 'pr_templates');
    v(d, 'pr_templates').disjuncts[0].found = 'a template opens every pull request';
    v(d, 'integration_tests_exist', 'svc').summary = 'all of svc sits in one directory';
  });
  const template = r.json.spotCheck.entries.find((e) => e.criterion === 'pr_templates');
  assert.deepEqual(template.holding, [{ id: v(r.json, 'pr_templates').disjuncts[0].id, found: 'a template opens every pull request' }]);
  const condition = crit('integration_tests_exist').skip.condition;
  const md = mdSection(r.md).replace(/\s+/g, ' ');
  const html = htmlSection(r.html);
  for (const [name, text] of [['markdown', md], ['html', html]]) {
    assert.ok(text.includes('Check these by hand'), `${name}: the heading`);
    for (const s of ['pr_templates', 'repository', 'FAIL', 'PASS']) assert.ok(text.includes(s), `${name}: the PASS entry shows ${s}`);
    for (const s of ['integration_tests_exist', 'svc', 'SKIP (does-not-apply)', 'all of svc sits in one directory']) assert.ok(text.includes(s), `${name}: the skip entry shows ${s}`);
  }
  // The Markdown gives the evidence in the list; the HTML gives it in the criterion's own entry, under Results by category.
  for (const s of [template.holding[0].id, 'a template opens every pull request', condition.slice(0, 24)]) assert.ok(md.includes(s), `markdown: the list shows ${s}`);
  const fold = (id) => textOf(elementAt(r.html, r.html.lastIndexOf('<details', r.html.indexOf(`<summary id="c-${id}"`))));
  for (const s of [template.holding[0].id, 'a template opens every pull request']) assert.ok(fold('pr_templates').includes(s), `html: the criterion's entry shows ${s}`);
  assert.ok(fold('integration_tests_exist').replace(/\s+/g, ' ').includes(condition.slice(0, 24)), 'html: the criterion\'s entry shows the skip condition');
});

// ── redaction ───────────────────────────────────────────────────────────────

test('values the spot-check copies from its base reach no written file as a secret or local path', (t) => {
  const ctx = setup(t);
  const base = finishAt(ctx, '2026-10-01T08:00:00.000Z');
  const secret = 'ghp_' + 'C'.repeat(36);
  const planted = structuredClone(base.json);
  planted.reportId = `${ctx.repo} ${secret}`;
  planted.revision = { ...planted.revision, commit: `${ctx.repo}/${secret}` };
  // An application only the base holds is listed as removed, by the id the base file gives it.
  for (const x of planted.verdicts.filter((y) => y.app === 'web')) x.app = `${ctx.repo}/web ${secret}`;
  writeFileSync(base.paths.json, JSON.stringify(planted));
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z');
  assert.notEqual(r.json.spotCheck.base, null, 'fixture: the planted report is the base');
  assert.equal(r.json.spotCheck.removedApplications.length, 1, 'fixture: the planted application is listed as removed');
  for (const text of [readFileSync(r.paths.json, 'utf8'), r.md, r.html]) {
    assert.ok(!text.includes(ctx.repo), 'no checkout path');
    assert.ok(!text.includes(secret), 'no secret');
  }
});

test('a spot-check entry renders without its optional detail, and a hand-edited spot-check is escaped', (t) => {
  const ctx = setup(t);
  finishAt(ctx, '2026-10-01T08:00:00.000Z');
  advance(ctx);
  const r = finishAt(ctx, '2026-10-02T08:00:00.000Z', (d) => passIt(d, 'pr_templates'));
  const edited = structuredClone(r.json);
  edited.spotCheck.entries[0] = { criterion: '<b>x</b>', app: '<i>y</i>', from: '<s>', to: 'PASS' };
  edited.spotCheck.removedApplications = ['<img src=x onerror=alert(1)>'];
  const rendered = { html: renderHtml(edited, { table: TABLE }), md: renderMarkdown(edited, { table: TABLE }) };
  for (const [name, text] of Object.entries(rendered)) {
    for (const markup of ['<img', '<b>x', '<i>y', '<s>']) assert.ok(!text.includes(markup), `${name} escapes ${markup}`);
  }
});
