// Shared fixtures for the agentic readiness tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TABLE, checkTable, createReport, finishReport, gitTree, scoreAxis, scoreReport, validateReport } from '../scripts/readiness.mjs';
import { systemsOf, tableSha256 } from '../scripts/lib/table.mjs';
import { skillInfo } from '../scripts/lib/provenance.mjs';
import { remoteIdentity } from '../scripts/lib/repository.mjs';

// ── fixtures ────────────────────────────────────────────────────────────────

/** The repository every in-memory tree stands for, so two of its reports can be compared. */
export const TEST_REPOSITORY = Object.freeze(remoteIdentity('https://example.com/demo.git'));

export function memTree(files) {
  return { files: Object.keys(files).sort(), read: (p) => (p in files ? files[p] : null), repository: { ...TEST_REPOSITORY } };
}

/** A fixed report id, so renderings of a test report are deterministic. */
export const REPORT_ID = '00000000-0000-4000-8000-000000000001';

/**
 * A report as finishReport leaves it for the renderers: a report id and
 * provenance (with the table's hash) set, and a draft's `run` folded into
 * provenance.run. A report that already has them is returned as it is.
 */
export function asFinished(report, table = TABLE) {
  if ('reportId' in report && 'provenance' in report) return report;
  const { run, ...rest } = report;
  const kept = Object.fromEntries(['harness', 'model'].filter((k) => typeof run?.[k] === 'string').map((k) => [k, run[k]]));
  const { name, version } = skillInfo();
  return { ...rest, reportId: REPORT_ID, provenance: { skill: { name, version }, table: { sha256: tableSha256(table) }, generator: 'finishReport', run: kept } };
}

export const BASE = {
  'README.md': '# demo',
  'svc/Dockerfile': 'FROM scratch',
  'svc/go.mod': 'module svc',
  'svc/main.go': 'package main',
  'web/Dockerfile': 'FROM scratch',
  'web/package.json': '{"name":"web"}',
  'web/src/a.ts': 'export {}',
};
export const AUDIT = { roots: ['.'], exclusions: [], hosted: [], verification: null };
// Declared and answering: the assessor recorded each as reachable when the run started.
export const FORGE = [{ kind: 'forge', instance: 'https://github.com/example/repo', reachable: true }];
export const TRACKER = [{ kind: 'tracker', instance: 'linear:EXAMPLE', reachable: true }];
/** Baseline audits declare both hosted systems, so every criterion can PASS. */
export const DECLARED = { ...AUDIT, hosted: [...FORGE, ...TRACKER] };

export const crit = (id, table = TABLE) => table.criteria.find((c) => c.id === id);

/**
 * The bundled table plus two criteria of shapes the helper supports and the
 * bundled table does not use: one that needs two hosted systems, with a
 * does-not-apply skip after its reachability skip, and one read from git history.
 */
export const WIDE = checkTable({
  ...TABLE,
  criteria: [
    ...TABLE.criteria,
    {
      id: 'two_systems',
      scope: 'repo',
      tag: 'forge',
      group: 'Way of working',
      reason: 'Agent work has to trace back to someone who asked for it.',
      source: 'a test fixture.',
      disjuncts: [{ id: 'two_systems.d1', text: 'A merged agent-dispatched pull request links to a work item with a named requester.', where: 'hosted', system: ['forge', 'tracker'] }],
      overrides: [],
      skip: { kind: 'unreachability', system: ['forge', 'tracker'], condition: 'forge or tracker access was not declared' },
      thenSkip: { kind: 'does-not-apply', system: null, condition: 'no merged pull request is agent-dispatched' },
    },
    {
      id: 'history_check',
      scope: 'repo',
      tag: 'history',
      group: 'Context for agents',
      reason: 'Documents become out of date.',
      source: 'a test fixture.',
      disjuncts: [
        { id: 'history_check.d1', text: '`README.md` was changed within 180 days of the assessed revision.', where: 'history', system: 'history' },
        { id: 'history_check.d2', text: '`AGENTS.md` was changed within 180 days of the assessed revision.', where: 'history', system: 'history' },
      ],
      overrides: [],
      skip: { kind: 'unreachability', system: 'history', condition: 'history is not available' },
    },
  ],
});
export const firstWith = (pred) => TABLE.criteria.find(pred);

/**
 * The first disjunct this audit can reach: in-tree, history (the in-memory trees
 * stand for full clones), or hosted in a declared system.
 */
export const reachable = (c, declared) => c.disjuncts.find((d) => d.where !== 'hosted' || systemsOf(d.system).every((s) => declared.has(s)));

/** The first system of a table disjunct or skip the audit did not declare: what a "not checked" finding or an unreachability skip names. */
export const undeclaredOf = (system, declared = new Set()) => systemsOf(system).find((s) => !declared.has(s));

/** A PASS by the first reachable way; a criterion with parts passes with none missing. */
export function pass(v, c, declared = new Set(['forge', 'tracker'])) {
  const d = reachable(c, declared);
  Object.assign(v, { result: 'PASS', summary: `${d.id} holds`, disjuncts: [{ id: d.id, holds: true, found: 'present' }], overrides: [], skip: null, checked: [] });
  if (c.parts) v.missing = [];
  else delete v.missing;
}

export function fail(v, c, declared = new Set()) {
  const disjuncts = c.disjuncts.map((d) => (d.where === 'hosted' && undeclaredOf(d.system, declared)
    ? { id: d.id, holds: false, found: 'not checked', system: undeclaredOf(d.system, declared) }
    : { id: d.id, holds: false, found: 'absent' }));
  Object.assign(v, { result: 'FAIL', summary: 'no condition holds', disjuncts, overrides: [], skip: null, checked: [] });
  delete v.missing;
}

export function skip(v, c, declared = new Set()) {
  const checked = c.skip.kind === 'unreachability'
    ? c.disjuncts.filter((d) => d.where === 'in-tree').map((d) => ({ id: d.id, holds: false, found: 'absent' }))
    : [];
  Object.assign(v, { result: 'SKIP', summary: `skipped: ${c.skip.kind}`, disjuncts: [], overrides: [], skip: { kind: c.skip.kind, system: c.skip.kind === 'unreachability' ? undeclaredOf(c.skip.system, declared) ?? systemsOf(c.skip.system)[0] : c.skip.system }, checked });
  delete v.missing;
}

/**
 * A complete, valid report: every entry PASS where the audit can reach a
 * disjunct, otherwise skipped as the table allows; every observation evidenced.
 */
export function complete({ files = BASE, audit = DECLARED, named = [], table = TABLE } = {}) {
  const tree = memTree(files);
  const report = createReport({ table, tree, audit, named });
  const declared = new Set(audit.hosted.map((h) => h.kind));
  for (const v of report.verdicts) {
    const c = table.criteria.find((x) => x.id === v.criterion);
    if (reachable(c, declared)) pass(v, c, declared);
    else skip(v, c, declared);
  }
  for (const o of report.observations) o.evidence = ['looked at the test suite'];
  report.scores = scoreReport(report, table);
  return { report, tree, table };
}

export const rescore = (ctx) => { ctx.report.scores = scoreReport(ctx.report, ctx.table); return ctx; };
export const errorsOf = ({ report, tree, table }) => validateReport(report, { table, tree }).errors.join('\n');
export const assertValid = (ctx) => assert.equal(errorsOf(ctx), '', 'expected a valid report');
export const find = (report, criterion, app = null) => report.verdicts.find((v) => v.criterion === criterion && v.app === app);
export const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── reading rendered HTML ───────────────────────────────────────────────────

const RECORD = /<script type="application\/json" id="readiness-report">([\s\S]*?)<\/script>/;
/** The report record embedded in a rendered HTML document, parsed. */
export const embeddedRecord = (html) => JSON.parse(RECORD.exec(html)[1]);
/** The page's markup in a rendered HTML document: the `main` element, without the head and the embedded record. */
export const pageOf = (html) => html.slice(html.indexOf('<main>'), html.indexOf('</main>') + '</main>'.length);
/** The HTML without its embedded record: what a reader sees, for checks on the rendered markup alone. */
export const withoutRecord = (html) => html.replace(RECORD, '');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e] ?? m;
});

// A tag's attributes, where a quoted value may hold `>`.
const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*`;

/** The element starting at `start`, through its matching close tag. */
export function elementAt(html, start) {
  const name = /^<([a-z0-9]+)/i.exec(html.slice(start))[1].toLowerCase();
  const tag = new RegExp(`<(\\/?)([a-z0-9]+)\\b${ATTRS}>`, 'gi');
  tag.lastIndex = start;
  let depth = 0;
  for (let m; (m = tag.exec(html));) {
    if (m[2].toLowerCase() !== name) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.lastIndex);
  }
  throw new Error(`unclosed <${name}>`);
}

/** The element whose opening tag contains `marker` (an attribute, say). */
export function elementWith(html, marker) {
  const at = html.indexOf(marker);
  assert.ok(at >= 0, `an element with ${marker}`);
  return elementAt(html, html.lastIndexOf('<', at));
}

/** Every element opening with `open` (e.g. '<tr') inside `html`, in order. */
export const elementsOf = (html, open) => [...html.matchAll(/<([a-z0-9]+)\b/gi)].filter((m) => `<${m[1]}` === open).map((m) => elementAt(html, m.index));

/** Visible text: no script or style, nothing inside a hidden or aria-hidden element, tags removed, references decoded. */
export function textOf(html) {
  let out = html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '');
  const hidden = new RegExp(`<[a-z0-9]+\\b(?:[^>"']|"[^"]*"|'[^']*')*?\\s(?:hidden|aria-hidden="true")(?=[\\s/>])${ATTRS}>`, 'i');
  for (let m; (m = hidden.exec(out));) {
    out = out.slice(0, m.index) + out.slice(m.index + elementAt(out, m.index).length);
  }
  return decode(out.replace(new RegExp(`<${ATTRS}>`, 'g'), ' ')).replace(/\s+/g, ' ');
}

// ── git repositories ─────────────────────────────────────────────────────────

export function gitRepo(files) {
  const repo = mkdtempSync(join(tmpdir(), 'readiness-repo-'));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(repo, path), content);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  return repo;
}

// ── scenarios and small tables ──────────────────────────────────────────────

/** A test named after a spec scenario; "Every scenario has a method" finds these by name. */
export const scenario = (name, fn) => test(name, fn);

/**
 * A small table for the scoring rules: rows are [id, scope, skipKind,
 * group]. Unreachability rows are forge-tagged and skip on forge.
 */
export function miniTable(rows) {
  return checkTable({
    tableVersion: TABLE.tableVersion,
    observations: [],
    criteria: rows.map(([id, scope = 'repo', skipKind = null, group = 'G']) => ({
      id,
      scope,
      tag: skipKind === 'unreachability' ? 'forge' : 'tree',
      group,
      reason: 'x',
      source: 'x',
      disjuncts: [{ id: `${id}.d1`, text: 'x', where: 'in-tree', system: null }],
      overrides: [],
      skip: skipKind ? { kind: skipKind, system: skipKind === 'unreachability' ? 'forge' : null, condition: 'x' } : null,
    })),
  });
}

/** Verdicts from rows of [criterion, result, app]. */
export function verdictsFor(table, rows) {
  return rows.map(([criterion, result, app = null]) => {
    const c = table.criteria.find((x) => x.id === criterion);
    const v = { criterion, app };
    if (result === 'PASS') pass(v, c);
    else if (result === 'FAIL') fail(v, c);
    else skip(v, c);
    return v;
  });
}

/** The score of a small table for rows of [criterion, result, app]. */
export const scoreOf = (table, rows, selected = []) => scoreAxis({ table, selected, verdicts: verdictsFor(table, rows) });

// ── real git repositories ────────────────────────────────────────────────────

export const REPO_FILES = { 'README.md': '# demo\n', 'svc/Dockerfile': 'FROM scratch\n', 'svc/go.mod': 'module svc\n', 'svc/main.go': 'package main\n' };

const GIT_ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

/** A real git repository with `files` committed; returns its path. */
export function committedRepo(files) {
  const repo = mkdtempSync(join(tmpdir(), 'readiness-rev-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  commit(repo, files, 'first');
  return repo;
}

export function commit(repo, files, message) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', [...GIT_ID, 'commit', '-q', '-m', message], { cwd: repo });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
}

/** A valid report for a full-history git checkout: skips where the table allows one that this audit can take, otherwise FAIL. */
export function reportFor(repo) {
  const tree = gitTree(repo);
  const report = createReport({ table: TABLE, tree, audit: AUDIT });
  for (const v of report.verdicts) {
    const c = TABLE.criteria.find((x) => x.id === v.criterion);
    if (c.skip && c.skip.system !== 'history') Object.assign(v, { result: 'SKIP', summary: 'skipped', skip: { kind: c.skip.kind, system: c.skip.system }, disjuncts: [], overrides: [], checked: c.skip.kind === 'unreachability' ? c.disjuncts.filter((d) => d.where === 'in-tree').map((d) => ({ id: d.id, holds: false, found: 'absent' })) : [] });
    else fail(v, c);
  }
  for (const o of report.observations) o.evidence = ['looked'];
  report.scores = scoreReport(report, TABLE);
  return { report, tree, table: TABLE };
}

// ── finished reports for the page ───────────────────────────────────────────

const MODEL_FILES = {
  'README.md': '# demo\n',
  'svc/Dockerfile': 'FROM scratch\n',
  'svc/go.mod': 'module svc\n',
  'svc/main.go': 'package main\n',
  'web/Dockerfile': 'FROM scratch\n',
  'web/package.json': '{"name":"web"}\n',
  'web/src/a.ts': 'export {}\n',
};

/** A finished report of a repository's second revision: a spot-check base, changes, an earlier report. */
export function finishedReport(t) {
  const repo = committedRepo(MODEL_FILES);
  const out = mkdtempSync(join(tmpdir(), 'readiness-model-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  const finishAt = (iso, edit) => {
    const { report, tree } = reportFor(repo);
    report.tableVersion = TABLE.tableVersion;
    edit(report);
    const result = finishReport({ draft: report, table: TABLE, tree, outDir: out, repoRoot: repo, now: () => new Date(iso) });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    return JSON.parse(readFileSync(result.paths.json, 'utf8'));
  };
  const passIt = (r, criterion, app = null) => pass(find(r, criterion, app), crit(criterion), new Set());
  finishAt('2026-10-01T08:00:00.000Z', (r) => passIt(r, 'agents_md'));
  commit(repo, { 'CHANGELOG.md': 'change\n' }, 'change');
  return finishAt('2026-10-02T08:00:00.000Z', (r) => { passIt(r, 'agents_md'); passIt(r, 'pr_templates'); passIt(r, 'lint_format', 'svc'); });
}

/**
 * The finished report with what a real run records only sometimes, written in by
 * hand: measured outcome signals, a proposal with its reach, and an earlier
 * report on another table with a bridge at the break.
 */
export function richReport(t) {
  const r = finishedReport(t);
  const display = r.scores.general.rate.display;
  r.outcomes = {
    window: { size: 50, before: '2026-10-02T08:00:00.000Z', first: 1, last: 3, count: 3 },
    signals: {
      agent_pr_clean_merge: { status: 'measured', display: '66.7%', numerator: 2, denominator: 3 },
      revert_rate: { status: 'empty' },
      ci_first_push_pass: { status: 'not-checked', system: 'forge', reason: 'no forge access' },
    },
    records: null,
  };
  r.proposals = [{ criterion: 'lint_format', moves: ['web'], reach: { entries: 1, applications: { moved: 1, failing: 1 } }, kind: 'document', summary: 'Add a linter configuration to web', acceptance: 'web has a linter configured', effort: 'small', requiresReview: false, riskTrigger: 'none' }];
  r.earlierReports = [
    { reportId: '00000000-0000-4000-8000-0000000000aa', revision: r.revision.commit, finishedAt: '2026-09-01T08:00:00.000Z', tableVersion: '0.9', tableSha256: 'f'.repeat(64), level: 3, rate: '50.0%', comparable: false, trend: 'table-break' },
    ...r.earlierReports,
  ];
  r.bridge = { reportId: '00000000-0000-4000-8000-0000000000aa', tableVersions: { from: '0.9', to: TABLE.tableVersion }, axes: [{ axis: 'general', from: '50.0%', to: display, change: 1.5 }] };
  return r;
}
