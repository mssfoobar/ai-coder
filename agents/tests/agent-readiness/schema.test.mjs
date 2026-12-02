// The published JSON Schema of a finished report (spec: Portable local
// reports). Checked with the helper's own minimal checker (lib/schema.mjs),
// which finishReport also runs before writing; a test refuses any keyword the
// checker does not implement, so it cannot silently ignore part of the schema.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLE, finishReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { SCHEMA_KEYWORDS, keywordsOf, loadSchema, schemaErrors } from '../../skills/agent-readiness/scripts/lib/schema.mjs';
import { REPO_FILES, committedRepo, crit, find, pass, reportFor, scenario, skip } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA = loadSchema();
const KEYWORDS = new Set(SCHEMA_KEYWORDS);
const check = (schema, value) => schemaErrors(value, schema);

/** Finished reports from the tests' own fixtures: one with history, a proposal and a change. */
function finishedReports(t) {
  const repo = committedRepo(REPO_FILES);
  const out = mkdtempSync(join(tmpdir(), 'readiness-schema-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  const ctx = reportFor(repo);
  ctx.report.run = { harness: 'claude-code' };
  const first = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, now: () => new Date('2026-10-11T08:00:00.000Z') });
  const second = structuredClone(ctx.report);
  pass(find(second, 'pr_templates'), crit('pr_templates'), new Set());
  second.proposals = [{ criterion: 'agents_md', kind: 'document', summary: 'Add AGENTS.md', acceptance: 'present', effort: 'small', requiresReview: false, riskTrigger: null }];
  const later = finishReport({ draft: second, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, generator: 'readiness.mjs report', now: () => new Date('2026-10-12T08:00:00.000Z') });
  return [first, later].map((r) => JSON.parse(readFileSync(r.paths.json, 'utf8')));
}

test('the schema uses only the keywords the checker implements', () => {
  assert.deepEqual([...keywordsOf(SCHEMA)].filter((k) => !KEYWORDS.has(k)), []);
  assert.equal(SCHEMA.$schema, 'https://json-schema.org/draft/2020-12/schema');
});

scenario('Published report schema', (t) => {
  const reports = finishedReports(t);
  assert.ok(reports[1].earlierReports.length === 1 && reports[1].changes.length === 1 && reports[1].proposals.length === 1, 'fixture: history, a change and a proposal');
  for (const r of reports) assert.deepEqual(check(SCHEMA, r), [], r.reportId);
  assert.deepEqual([...SCHEMA.required].sort(), Object.keys(reports[0]).sort(), 'required top-level properties are exactly what finishReport writes');
  assert.deepEqual(Object.keys(SCHEMA.properties).sort(), [...SCHEMA.required].sort(), 'and every described top-level property is required');
});

/**
 * The shapes a real clone produces that the remote-less fixture above does not:
 * a remote repository identity, the run's model, and an earlier report that
 * does not parse.
 */
function remoteReport(t) {
  const repo = committedRepo(REPO_FILES);
  execFileSync('git', ['remote', 'add', 'origin', 'git@Host.example:o/r.git'], { cwd: repo });
  const out = mkdtempSync(join(tmpdir(), 'readiness-schema-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  mkdirSync(join(out, 'readiness-broken'));
  writeFileSync(join(out, 'readiness-broken', 'readiness.json'), '{ not json');
  const ctx = reportFor(repo);
  for (const v of ctx.report.verdicts.filter((x) => x.result === 'SKIP')) skip(v, crit(v.criterion));
  ctx.report.run = { harness: 'claude-code', model: 'claude-opus-5-5' };
  const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, now: () => new Date('2026-10-12T08:00:00.000Z') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return JSON.parse(readFileSync(result.paths.json, 'utf8'));
}

test('a report from a clone with a remote conforms, and records one score and no alignment', (t) => {
  const r = remoteReport(t);
  assert.deepEqual([r.repository.basis, r.repository.remote, r.provenance.run.model], ['remote', 'host.example/o/r', 'claude-opus-5-5'], 'fixture: the shapes under test');
  assert.ok(r.earlierReports.length === 1 && r.earlierReports[0].unreadable === true, 'fixture: an unreadable earlier report');
  assert.deepEqual(check(SCHEMA, r), []);
  assert.deepEqual(Object.keys(r.scores), ['general']);
  assert.equal('alignment' in r, false);
  assert.equal(r.schemaVersion, '4.0');
});

test('the schema describes one score: no alignment property, score or bridge axis', () => {
  assert.equal('alignment' in SCHEMA.properties, false);
  assert.deepEqual(Object.keys(SCHEMA.properties.scores.properties), ['general']);
  assert.equal(SCHEMA.properties.scores.additionalProperties, false);
  assert.equal(/alignment|portal|schema 3\./i.test(readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'references', 'report.schema.json'), 'utf8')), false, 'and names none of them in a description');
});

test('a draft without the optional lists is finished with them, and conforms', (t) => {
  const repo = committedRepo(REPO_FILES);
  const out = mkdtempSync(join(tmpdir(), 'readiness-schema-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  const ctx = reportFor(repo);
  const draft = structuredClone(ctx.report);
  delete draft.proposals;
  delete draft.named;
  delete draft.audit.developerAdded;
  for (const v of draft.verdicts.filter((x) => x.result !== 'SKIP')) {
    delete v.overrides;
    delete v.checked;
    delete v.skip;
  }
  const result = finishReport({ draft, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, now: () => new Date('2026-10-12T08:00:00.000Z') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const r = JSON.parse(readFileSync(result.paths.json, 'utf8'));
  assert.deepEqual(check(SCHEMA, r), []);
  assert.deepEqual([r.proposals, r.named, r.audit.developerAdded], [[], [], []]);
  for (const v of r.verdicts.filter((x) => x.result !== 'SKIP')) assert.deepEqual([v.overrides, v.checked, v.skip], [[], [], null], v.criterion);
});

test('a draft whose finished report would not conform to the schema is refused, naming the field, and writes nothing', (t) => {
  const repo = committedRepo(REPO_FILES);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const failed = (d) => d.verdicts.find((v) => v.result === 'FAIL');
  const where = (f) => (f.app === null ? {} : { moves: [f.app] });
  const proposal = (d, extra) => { const f = failed(d); d.proposals = [{ criterion: f.criterion, ...where(f), kind: 'practice', summary: 'do it', acceptance: 'it passes', effort: 'small', requiresReview: false, riskTrigger: null, ...extra }]; };
  const local = (d) => failed(d).disjuncts.find((x) => x.found !== 'not checked');
  for (const [name, change, message] of [
    ['a proposal with only a summary', (d) => { const f = failed(d); d.proposals = [{ criterion: f.criterion, ...where(f), kind: 'practice', summary: 'do it' }]; }, /proposals\[0\]\.acceptance must be a non-empty string[\s\S]*proposals\[0\]\.effort must be one of small, medium, large[\s\S]*proposals\[0\]\.requiresReview must be true or false/],
    ['a verification scope given as text', (d) => { d.audit.verification = 'full'; }, /audit\.verification must be an object/],
    ['requiresReview as a string', (d) => proposal(d, { requiresReview: 'yes' }), /proposals\[0\]\.requiresReview must be true or false/],
    ['riskTrigger as a number', (d) => proposal(d, { riskTrigger: 3 }), /proposals\[0\]\.riskTrigger must be one of none, security/],
    ['an effort outside the enumeration', (d) => proposal(d, { effort: 'tiny' }), /proposals\[0\]\.effort must be one of/],
    ['a finding naming an unknown system', (d) => { local(d).system = 'nope'; }, /system must be one of forge, tracker, history \(or left out\)$/m],
    // What validation does not name itself, the schema check before writing still refuses.
    ['a finding whose holds is not a boolean', (d) => { local(d).holds = 'no'; }, /would not conform to references\/report\.schema\.json: \/verdicts\/\d+\/disjuncts\/\d+\/holds: must be boolean/],
  ]) {
    const ctx = reportFor(repo);
    change(ctx.report);
    const out = mkdtempSync(join(tmpdir(), 'readiness-schema-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, now: () => new Date('2026-10-12T08:00:00.000Z') });
    assert.equal(result.ok, false, name);
    assert.match(result.errors.join('\n'), message, name);
    assert.deepEqual(readdirSync(out), [], `${name}: nothing written`);
  }
  // Controls: each accepted value of the fields above finishes and conforms.
  for (const [name, change] of [
    ['a verification scope object', (d) => { d.audit.verification = { scope: 'unit tests' }; }],
    ['a full proposal with every risk trigger left out', (d) => { proposal(d, {}); delete d.proposals[0].riskTrigger; }],
    ['a proposal with a risk trigger', (d) => proposal(d, { riskTrigger: 'self-change', requiresReview: true, effort: 'large' })],
  ]) {
    const ctx = reportFor(repo);
    change(ctx.report);
    const out = mkdtempSync(join(tmpdir(), 'readiness-schema-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo, now: () => new Date('2026-10-12T08:00:00.000Z') });
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result.errors)}`);
    assert.deepEqual(check(SCHEMA, JSON.parse(readFileSync(result.paths.json, 'utf8'))), [], name);
  }
});

test('the checker rejects what the schema rules out', (t) => {
  const [good, good2] = finishedReports(t);
  for (const [name, change, message] of [
    ['schema 2.0', { schemaVersion: '2.0' }, /\/schemaVersion: must be "4\.0"/],
    ['schema 3.2, which the helper no longer writes', { schemaVersion: '3.2' }, /\/schemaVersion: must be "4\.0"/],
    ['schema 4.1, which this helper does not write', { schemaVersion: '4.1' }, /\/schemaVersion: must be "4\.0"/],
    ['a second score', { scores: { ...good.scores, alignment: null } }, /\/scores: unexpected property alignment/],
    ['a score without its two parts', { scores: { general: { ...good.scores.general, parts: undefined } } }, /\/scores\/general: missing parts|\/scores\/general: matches none of anyOf/],
    ['a bridge on an alignment axis', { bridge: { reportId: null, tableVersions: { from: '0.9', to: '1.0' }, axes: [{ axis: 'alignment', from: '1.0%', to: '2.0%', change: 1 }] } }, /\/bridge: matches none of anyOf/],
    ['no bridge', { bridge: undefined }, /missing bridge/],
    ['a bridge with an unknown axis', { bridge: { reportId: null, tableVersions: { from: '2.0', to: '3.0' }, axes: [{ axis: 'speed', from: '1.0%', to: '2.0%', change: 1 }] } }, /\/bridge: matches none of anyOf/],
    ['a history entry with no trend', { earlierReports: [{ reportId: null, revision: null, finishedAt: null, tableVersion: null, tableSha256: null, level: null, rate: null, comparable: false, unreadable: true }] }, /\/earlierReports\/0: missing trend/],
    ['a history entry with an unknown trend', { earlierReports: [{ reportId: null, revision: null, finishedAt: null, tableVersion: null, tableSha256: null, level: null, rate: null, comparable: false, trend: 'joined', unreadable: true }] }, /\/earlierReports\/0\/trend: must be one of/],
    ['a sample label, which no report of this schema carries', { inventory: [{ ...good.inventory[0], selection: 'sampled' }] }, /\/inventory\/0\/selection: must be one of/],
    ['no reportId', { reportId: undefined }, /missing reportId/],
    ['a short reportId', { reportId: '00000000-0000-4000-8000-00000000000' }, /\/reportId: does not match/],
    ['a local finish time', { finishedAt: '2026-10-12T08:00:00+08:00' }, /\/finishedAt: does not match/],
    ['an unknown generator', { provenance: { ...good.provenance, generator: 'hand' } }, /\/provenance\/generator: must be one of/],
    ['free-form run', { provenance: { ...good.provenance, run: { note: 'x' } } }, /\/provenance\/run: unexpected property note/],
    ['an unknown repository basis', { repository: { ...good.repository, basis: 'guess' } }, /\/repository\/basis/],
    ['a level of 6', { scores: { ...good.scores, general: { ...good.scores.general, level: 6 } } }, /\/scores: matches none|\/scores\/general/],
    ['a proposal with no reach', { proposals: [{ ...good2.proposals[0], reach: undefined }] }, /\/proposals\/0: missing reach/],
    ['a proposal of an unknown kind', { proposals: [{ ...good2.proposals[0], kind: 'config' }] }, /\/proposals\/0\/kind: must be one of/],
    ['a proposal with empty moves', { proposals: [{ ...good2.proposals[0], moves: [] }] }, /\/proposals\/0\/moves: fewer than 1 items/],
    ['no spot-check', { spotCheck: undefined }, /missing spotCheck/],
    ['a spot-check entry in an unknown state', { spotCheck: { ...good2.spotCheck, entries: [{ criterion: 'pr_templates', app: null, from: 'MAYBE', to: 'PASS', summary: null, holding: [], skipCondition: null }] } }, /\/spotCheck\/entries\/0\/from: must be one of/],
    ['a spot-check with an unknown reason for no base', { spotCheck: { ...good.spotCheck, noBase: 'lost' } }, /\/spotCheck\/noBase: must be one of/],
    ['a verdict result MAYBE', { verdicts: [{ ...good.verdicts[0], result: 'MAYBE' }] }, /\/verdicts\/0\/result: must be one of/],
  ]) {
    const bad = JSON.parse(JSON.stringify({ ...good, ...change }));
    assert.match(check(SCHEMA, bad).join('\n'), message, name);
  }
  // Boundaries: a level of 1 and 5 conform; 0 does not.
  for (const [level, ok] of [[0, false], [1, true], [5, true]]) {
    const r = { ...good, scores: { ...good.scores, general: { ...good.scores.general, level } } };
    assert.equal(check(SCHEMA, r).length === 0, ok, `level ${level}`);
  }
});

test('every test INVARIANTS.md cites exists in the file it names', () => {
  const text = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'INVARIANTS.md'), 'utf8');
  const cited = [...text.matchAll(/`([a-z-]+\.test\.mjs)`: ([^|`]+)/g)].flatMap((m) => [...m[2].matchAll(/\*([^*]+)\*/g)].map((n) => [m[1], n[1]]));
  assert.ok(cited.length >= 20, `parsed ${cited.length} citations`);
  const missing = cited.filter(([file, name]) => {
    if (!existsSync(join(HERE, file))) return true;
    const source = readFileSync(join(HERE, file), 'utf8');
    return ![`'${name}'`, `"${name}"`, `'${name.replace(/'/g, "\\'")}'`].some((quoted) => source.includes(`(${quoted},`));
  });
  assert.deepEqual(missing, []);
  // Every row names a test, and every test file a row names exists.
  const rows = text.split('\n').filter((l) => l.startsWith('| ') && !/^\| (Invariant|---)/.test(l));
  assert.ok(rows.length >= 20, `parsed ${rows.length} rows`);
  for (const row of rows) assert.match(row.split(' | ').at(-1), /`[a-z-]+\.test\.mjs`: \*/, `this row names no test: ${row.slice(0, 80)}`);
  for (const gone of ['publish.test.mjs', 'viewer.test.mjs', 'report-page.test.mjs', 'report-model.test.mjs']) assert.equal(text.includes(gone), false, `no row cites ${gone}, which is gone`);
});
