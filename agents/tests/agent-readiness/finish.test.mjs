// Finishing a report: finishReport and the
// `report` command score, validate and write JSON, Markdown and HTML into a new
// directory, all or nothing, with the history and changes of earlier reports.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TABLE, TABLE_SHA256, finishReport, gitTree, renderHtml, renderMarkdown, scoreReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { skillInfo } from '../../skills/agent-readiness/scripts/lib/provenance.mjs';
import { main } from '../../skills/agent-readiness/scripts/lib/cli.mjs';
import { REPORT_ID, commit, committedRepo, crit, elementAt, elementsOf, fail, find, pass, reachable, reportFor, scenario, skip, textOf } from './helpers.mjs';

const { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, mkdirSync } = nodeFs;

/** A fresh repo (one application, svc, unless `extra` adds more), its draft, and an output directory outside it. */
function setup(t, extra = {}) {
  const repo = committedRepo({ 'README.md': '# demo\n', 'svc/Dockerfile': 'FROM scratch\n', 'svc/go.mod': 'module svc\n', 'svc/main.go': 'package main\n', ...extra });
  const out = mkdtempSync(join(tmpdir(), 'readiness-out-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  const { report } = reportFor(repo);
  return { repo, out, draft: report, tree: gitTree(repo) };
}

const clock = (iso) => () => new Date(iso);
const finish = (ctx, draft, iso, extra = {}) => finishReport({ draft, table: TABLE, tree: ctx.tree, outDir: ctx.out, repoRoot: ctx.repo, now: clock(iso), ...extra });

/** Every file under `dir`, with its bytes, for byte-identity checks. */
function snapshot(dir) {
  const files = {};
  const walk = (d, prefix) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const rel = `${prefix}${e.name}`;
      if (e.isDirectory()) walk(join(d, e.name), `${rel}/`);
      else files[rel] = readFileSync(join(d, e.name)).toString('base64');
    }
  };
  walk(dir, '');
  return files;
}

const reportsIn = (dir) => readdirSync(dir).filter((n) => n.startsWith('readiness-'));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const withTemplatePassing = (draft) => {
  const copy = structuredClone(draft);
  pass(find(copy, 'pr_templates'), crit('pr_templates'), new Set());
  return copy;
};

scenario('Finishing a report', (t) => {
  const ctx = setup(t);
  const result = finish(ctx, { ...ctx.draft, run: { harness: 'claude-code', model: 'claude-opus-5-5' } }, '2026-10-01T08:00:00.000Z', { newId: () => REPORT_ID });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  const { run, ...draft } = structuredClone(ctx.draft);
  assert.deepEqual(run, {}, 'fixture: createReport leaves an empty run');
  const expected = {
    ...draft,
    reportId: REPORT_ID,
    finishedAt: '2026-10-01T08:00:00.000Z',
    provenance: { skill: { ...skillInfo() }, table: { sha256: TABLE_SHA256 }, generator: 'finishReport', run: { harness: 'claude-code', model: 'claude-opus-5-5' } },
    earlierReports: [],
    changes: [],
    spotCheck: { base: null, noBase: 'no-earlier-report', entries: [], removedApplications: [], addedApplications: [] },
  };
  expected.scores = scoreReport(expected, TABLE);
  assert.deepEqual(json, expected, 'the draft with identity, provenance, scores, finish time, history and changes set, and run folded into provenance');
  assert.deepEqual(Object.keys(json).slice(0, 4), ['schemaVersion', 'reportId', 'finishedAt', 'provenance'], 'identity first, so a reader of the file sees which report it is');
  assert.equal(result.reportId, REPORT_ID);
  assert.equal(readFileSync(result.paths.md, 'utf8'), renderMarkdown(json, { table: TABLE }));
  assert.equal(readFileSync(result.paths.html, 'utf8'), renderHtml(json, { table: TABLE }));
  assert.deepEqual(result.levels.general, { level: json.scores.general.level, rate: json.scores.general.rate.display });
  assert.deepEqual(result.warnings, []);
  // The command prints the same and exits 0, and records itself as the generator.
  const draftPath = join(ctx.out, 'draft.json');
  writeFileSync(draftPath, JSON.stringify(ctx.draft));
  const lines = [];
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', join(ctx.out, 'cli')], { out: (l) => lines.push(l), err: (l) => lines.push(`ERR ${l}`), now: clock('2026-10-01T09:00:00.000Z') });
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(lines.some((l) => l === `readiness: level ${json.scores.general.level}, ${json.scores.general.rate.display} of criteria pass`), lines.join('\n'));
  assert.ok(lines.some((l) => /^html: .*readiness\.html$/.test(l) && l.startsWith('html: /')), 'an absolute path to the HTML');
  const cliJson = readJson(join(ctx.out, 'cli', reportsIn(join(ctx.out, 'cli'))[0], 'readiness.json'));
  assert.ok(lines.includes(`report: ${cliJson.reportId}`), 'the report id is printed');
  assert.equal(cliJson.provenance.generator, 'readiness.mjs report');
  assert.notEqual(cliJson.reportId, json.reportId, 'every finish gets a new id');
  assert.ok(!lines.some((l) => l.startsWith('ERR')), lines.join('\n'));
});

scenario('Finishing an invalid report', (t) => {
  const ctx = setup(t);
  assert.equal(finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z').ok, true);
  const before = snapshot(ctx.out);
  const bad = structuredClone(ctx.draft);
  delete find(bad, 'pr_templates').summary;
  find(bad, 'agents_md').result = 'MAYBE';
  const result = finish(ctx, bad, '2026-10-01T09:00:00.000Z');
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /pr_templates \(repository\): needs a one-line summary/.test(e)));
  assert.ok(result.errors.some((e) => /agents_md \(repository\): result must be PASS, FAIL or SKIP/.test(e)));
  assert.deepEqual(snapshot(ctx.out), before, 'byte-identical, with no new or temporary entry');
  // The command prints each error on its own line and exits 1.
  const draftPath = join(tmpdir(), `readiness-bad-${process.pid}.json`);
  writeFileSync(draftPath, JSON.stringify(bad));
  t.after(() => rmSync(draftPath, { force: true }));
  const errs = [];
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', ctx.out], { out: () => {}, err: (l) => errs.push(l) });
  assert.equal(code, 1);
  assert.ok(errs.length >= 2 && errs.every((l) => !l.includes('\n')), errs.join(' | '));
  assert.deepEqual(snapshot(ctx.out), before);
});

scenario('Write failure keeps earlier reports', (t) => {
  const ctx = setup(t);
  assert.equal(finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z').ok, true);
  const before = snapshot(ctx.out);
  let writes = 0;
  const failingFs = { ...nodeFs, writeFileSync: (...args) => { writes += 1; if (writes === 2) throw new Error('disk full'); return nodeFs.writeFileSync(...args); } };
  const result = finish(ctx, ctx.draft, '2026-10-01T09:00:00.000Z', { fs: failingFs });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /disk full/);
  assert.equal(writes, 2, 'the failure came after one file was written');
  assert.deepEqual(snapshot(ctx.out), before, 'no partial directory, earlier report unchanged');
  // Through the command too.
  const draftPath = join(tmpdir(), `readiness-ok-${process.pid}.json`);
  writeFileSync(draftPath, JSON.stringify(ctx.draft));
  t.after(() => rmSync(draftPath, { force: true }));
  writes = 0;
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', ctx.out], { out: () => {}, err: () => {}, fs: failingFs });
  assert.notEqual(code, 0);
  assert.deepEqual(snapshot(ctx.out), before);
});

scenario('Output inside the assessed repository', (t) => {
  const ctx = setup(t);
  const outDir = join(ctx.repo, 'reports');
  const at = '2026-10-01T08:00:00.000Z';
  const name = `readiness-20261001T080000Z-${ctx.draft.revision.commit.slice(0, 8)}`;
  const tree = { ...ctx.tree, files: [...ctx.tree.files, `reports/${name}/readiness.html`] };
  const result = finishReport({ draft: ctx.draft, table: TABLE, tree, outDir, repoRoot: ctx.repo, now: clock(at) });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes(`reports/${name}/readiness.html`)), result.errors.join(' | '));
  assert.equal(nodeFs.existsSync(outDir), false, 'nothing written');
});

scenario('Level over time', (t) => {
  const ctx = setup(t);
  assert.equal(finish(ctx, withTemplatePassing(ctx.draft), '2026-10-01T08:00:00.000Z').ok, true);
  assert.equal(finish(ctx, ctx.draft, '2026-10-02T08:00:00.000Z').ok, true);
  const third = finish(ctx, ctx.draft, '2026-10-03T08:00:00.000Z');
  const json = readJson(third.paths.json);
  assert.deepEqual(json.earlierReports.map((e) => e.finishedAt), ['2026-10-01T08:00:00.000Z', '2026-10-02T08:00:00.000Z']);
  for (const e of json.earlierReports) {
    assert.equal(e.revision, ctx.draft.revision.commit);
    assert.equal(e.tableVersion, TABLE.tableVersion);
    assert.equal(e.comparable, true);
    assert.ok(Number.isInteger(e.level) && /%$/.test(e.rate), JSON.stringify(e));
  }
  const html = readFileSync(third.paths.html, 'utf8');
  const rows = elementsOf(elementAt(html, html.indexOf('<table', html.indexOf('<h2 id="history">'))), '<tr').slice(1).map(textOf);
  assert.deepEqual(rows.map((r) => r.trim().split(' ')[0]), ['2026-10-01T08:00:00.000Z', '2026-10-02T08:00:00.000Z'], 'each earlier report, oldest first');
  assert.ok(textOf(html.slice(0, html.indexOf('<h2'))).includes('finished 2026-10-03T08:00:00.000Z'), 'and the new one in the header');
});

scenario('History across table versions', (t) => {
  const ctx = setup(t);
  const old = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
  const oldJson = readJson(old.paths.json);
  writeFileSync(old.paths.json, JSON.stringify({ ...oldJson, tableVersion: '0.9' }));
  const hosted = finish(ctx, ctx.draft, '2026-10-02T08:00:00.000Z');
  const hostedJson = readJson(hosted.paths.json);
  writeFileSync(hosted.paths.json, JSON.stringify({ ...hostedJson, audit: { ...hostedJson.audit, hosted: [{ kind: 'forge', instance: 'https://example.test/repo' }] } }));
  const result = finish(ctx, withTemplatePassing(ctx.draft), '2026-10-03T08:00:00.000Z');
  const json = readJson(result.paths.json);
  assert.deepEqual(json.earlierReports.map((e) => [e.tableVersion, e.comparable]), [['0.9', false], [TABLE.tableVersion, false]]);
  assert.deepEqual(json.changes, [], 'no comparable earlier report, so no changes');
});

scenario('Unreadable earlier report', (t) => {
  const ctx = setup(t);
  mkdirSync(join(ctx.out, 'readiness-broken'), { recursive: true });
  writeFileSync(join(ctx.out, 'readiness-broken', 'readiness.json'), '{ not json');
  mkdirSync(join(ctx.out, 'readiness-old'), { recursive: true });
  writeFileSync(join(ctx.out, 'readiness-old', 'readiness.json'), JSON.stringify({ schemaVersion: '2.0', tableVersion: '1.0', finishedAt: null, scores: { general: { verifiedLevel: 0 } } }));
  const result = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.equal(json.earlierReports.length, 2);
  for (const e of json.earlierReports) assert.deepEqual([e.unreadable, e.level, e.rate, e.comparable], [true, null, null, false]);
});

test('an earlier report of another schema major is listed as unreadable, however complete it is', (t) => {
  const ctx = setup(t);
  const first = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
  const whole = readJson(first.paths.json);
  writeFileSync(first.paths.json, JSON.stringify({ ...whole, schemaVersion: '3.2' }));
  const result = finish(ctx, withTemplatePassing(ctx.draft), '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.deepEqual(json.earlierReports.map((e) => [e.unreadable, e.comparable]), [[true, false]]);
  assert.deepEqual(json.changes, [], 'and nothing is compared with it');
  // Control: the same report on this schema major is read.
  writeFileSync(first.paths.json, JSON.stringify(whole));
  const again = readJson(finish(ctx, withTemplatePassing(ctx.draft), '2026-10-03T08:00:00.000Z').paths.json);
  assert.equal(again.earlierReports[0].unreadable ?? false, false);
  assert.equal(again.earlierReports[0].comparable, true);
});

scenario('Changes since the previous report', (t) => {
  const ctx = setup(t);
  const earlier = structuredClone(ctx.draft);
  fail(find(earlier, 'pr_templates'), crit('pr_templates'));
  const skippable = TABLE.criteria.find((c) => c.scope === 'repo' && c.skip?.kind === 'does-not-apply');
  skip(find(earlier, skippable.id), skippable);
  assert.equal(finish(ctx, earlier, '2026-10-01T08:00:00.000Z').ok, true);
  const later = structuredClone(ctx.draft);
  pass(find(later, 'pr_templates'), crit('pr_templates'), new Set());
  pass(find(later, skippable.id), skippable, new Set());
  const result = finish(ctx, later, '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  const since = ctx.draft.revision.commit;
  const changed = json.changes.filter((c) => ['pr_templates', skippable.id].includes(c.criterion)).sort((a, b) => a.criterion.localeCompare(b.criterion));
  const expected = [
    { criterion: 'pr_templates', app: null, from: 'FAIL', to: 'PASS', since },
    { criterion: skippable.id, app: null, from: 'SKIP', to: 'PASS', since },
  ].sort((a, b) => a.criterion.localeCompare(b.criterion));
  assert.deepEqual(changed, expected);
  assert.ok(json.changes.every((c) => c.from !== c.to), 'no unchanged entry is listed');
  const unchanged = json.verdicts.find((v) => !json.changes.some((c) => c.criterion === v.criterion && c.app === v.app));
  assert.ok(unchanged, 'fixture: some entries are unchanged');
  // Every criterion id is in its own row already, so look only at the changes list.
  const html = readFileSync(result.paths.html, 'utf8');
  const heading = html.indexOf('<h2 id="changes">');
  assert.ok(heading > 0, 'the HTML has a changes section');
  const items = elementsOf(elementAt(html, html.indexOf('<ul', heading)), '<li').map((i) => textOf(i).trim());
  assert.equal(items.length, json.changes.length, 'one item per change');
  for (const c of expected) assert.ok(items.includes(`${crit(c.criterion).title} ${c.criterion} : ${c.from} → ${c.to} (since ${c.since} )`), `${c.criterion} shown as a change: ${items.join(' | ')}`);
});

scenario('Declared system recorded as not answering', (t) => {
  // The forge of the fixture scenario *Declared system unavailable*: a URL where nothing listens. The assessor tried it when the run started and recorded
  // that it did not answer. However the rest of the draft reads, the run stops: no report, and the error names the forge.
  const ctx = setup(t);
  const url = 'https://127.0.0.1:9/example/repo';
  const draft = structuredClone(ctx.draft);
  draft.audit.hosted = [{ kind: 'tracker', instance: 'linear:EXAMPLE', reachable: true }, { kind: 'forge', instance: url, reachable: false }];
  const result = finish(ctx, draft, '2026-10-01T08:00:00.000Z');
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1, JSON.stringify(result.errors));
  assert.match(result.errors[0], /^audit\.hosted\[1\]: the declared forge did not answer when the run started, so no report is produced/);
  assert.ok(!result.errors[0].includes('127.0.0.1'), 'the error names the field and the system, never the value');
  assert.deepEqual(reportsIn(ctx.out), [], 'nothing written');
  // Both declared systems down: each is named.
  draft.audit.hosted[0].reachable = false;
  const both = finish(ctx, draft, '2026-10-01T08:00:00.000Z');
  assert.deepEqual(both.errors.map((e) => e.split(':')[0]), ['audit.hosted[0]', 'audit.hosted[1]']);
  assert.match(both.errors[0], /the declared tracker did not answer/);
  // Through the command: one line per unreachable system, exit 1, nothing written.
  draft.audit.hosted[0].reachable = true;
  const draftPath = join(ctx.out, 'unavailable.json');
  writeFileSync(draftPath, JSON.stringify(draft));
  const errs = [];
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', join(ctx.out, 'cli')], { out: () => {}, err: (l) => errs.push(l) });
  assert.equal(code, 1);
  assert.equal(errs.filter((l) => /the declared forge did not answer/.test(l)).length, 1, errs.join(' | '));
  assert.ok(!nodeFs.existsSync(join(ctx.out, 'cli')) || reportsIn(join(ctx.out, 'cli')).length === 0, 'no report from the command');
  // No answer recorded at all is refused too (each kind of unrecorded value in the next test).
  const unrecorded = finish(ctx, { ...draft, audit: { ...draft.audit, hosted: [{ kind: 'forge', instance: url }] } }, '2026-10-01T08:00:00.000Z');
  assert.equal(unrecorded.ok, false);
  assert.ok(unrecorded.errors.some((e) => /^audit\.hosted\[0\]: record whether the declared forge answered/.test(e)), JSON.stringify(unrecorded.errors));
  assert.deepEqual(reportsIn(ctx.out), [], 'still nothing written');
});

test('a declared system whose reachability was not recorded is refused, naming it', (t) => {
  const ctx = setup(t);
  for (const reachable of [undefined, null, 'yes', 1]) {
    const draft = structuredClone(ctx.draft);
    draft.audit.hosted = [{ kind: 'forge', instance: 'https://github.com/example/repo', ...(reachable === undefined ? {} : { reachable }) }];
    const result = finish(ctx, draft, '2026-10-01T08:00:00.000Z');
    assert.equal(result.ok, false, String(reachable));
    assert.ok(result.errors.some((e) => /^audit\.hosted\[0\]: record whether the declared forge answered when the run started/.test(e)), `${reachable}: ${JSON.stringify(result.errors)}`);
  }
  assert.deepEqual(reportsIn(ctx.out), [], 'nothing written');
});

test('a malformed draft returns errors and writes nothing; it never throws', (t) => {
  const ctx = setup(t);
  const without = (field) => { const d = structuredClone(ctx.draft); delete d[field]; return d; };
  const drafts = { null: null, empty: {}, noInventory: without('inventory'), verdictsObject: { ...structuredClone(ctx.draft), verdicts: {} }, nullVerdict: { ...structuredClone(ctx.draft), verdicts: [null] } };
  for (const [name, draft] of Object.entries(drafts)) {
    const result = finish(ctx, draft, '2026-10-01T08:00:00.000Z');
    assert.equal(result.ok, false, name);
    assert.ok(result.errors.length && result.errors.every((e) => typeof e === 'string' && !e.includes('\n')), `${name}: ${JSON.stringify(result.errors)}`);
    assert.ok(!result.errors.some((e) => e.startsWith('the report could not be finished')), `${name}: named by the shape check, not caught as an exception`);
  }
  assert.deepEqual(reportsIn(ctx.out), [], 'nothing written');
  // Proposals are optional: a draft without them finishes.
  assert.equal(finish(ctx, without('proposals'), '2026-10-01T08:00:00.000Z').ok, true);
  // The command prints errors, never a stack trace, for a malformed draft or an unreadable repository.
  const draftPath = join(ctx.out, 'empty.json');
  writeFileSync(draftPath, '{}');
  for (const repo of [ctx.repo, join(ctx.out, 'no-such-repo')]) {
    const errs = [];
    let code;
    assert.doesNotThrow(() => { code = main(['report', draftPath, '--repo', repo, '--out', join(ctx.out, 'cli')], { out: () => {}, err: (l) => errs.push(l) }); });
    assert.equal(code, 1, repo);
    assert.ok(errs.length && errs.every((l) => !l.includes('\n') && !/^\s*at /.test(l)), errs.join(' | '));
  }
});

test('an earlier report that parses but lacks what history reads is listed as unreadable', (t) => {
  const ctx = setup(t);
  const first = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
  assert.equal(first.ok, true);
  const broken = readJson(first.paths.json);
  delete broken.verdicts;
  writeFileSync(first.paths.json, JSON.stringify(broken));
  mkdirSync(join(ctx.out, 'readiness-bare'));
  writeFileSync(join(ctx.out, 'readiness-bare', 'readiness.json'), JSON.stringify({ schemaVersion: '3.0', scores: {} }));
  const result = finish(ctx, ctx.draft, '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.equal(json.earlierReports.length, 2);
  assert.ok(json.earlierReports.every((e) => e.unreadable === true && e.comparable === false), JSON.stringify(json.earlierReports));
  assert.deepEqual(json.changes, []);
});

test('changes are keyed by application for application criteria', (t) => {
  // Two applications, and only one changes: keyed by criterion alone, the two entries collide.
  const ctx = setup(t, { 'web/Dockerfile': 'FROM scratch\n', 'web/package.json': '{"name":"web"}\n', 'web/src/a.ts': 'export {}\n' });
  const apps = ctx.draft.inventory.filter((a) => a.selection !== 'not-selected').map((a) => a.id).sort();
  assert.deepEqual(apps, ['svc', 'web'], 'fixture: two selected applications');
  const lint = crit('lint_format');
  assert.ok(lint.scope === 'app' && ['svc', 'web'].every((app) => find(ctx.draft, 'lint_format', app).result === 'FAIL'), 'fixture: lint_format fails on both');
  const earlier = structuredClone(ctx.draft);
  pass(find(earlier, 'lint_format', 'web'), lint, new Set());
  assert.equal(finish(ctx, earlier, '2026-10-01T08:00:00.000Z').ok, true);
  const later = structuredClone(earlier);
  pass(find(later, 'lint_format', 'svc'), lint, new Set());
  const result = finish(ctx, later, '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(readJson(result.paths.json).changes, [{ criterion: 'lint_format', app: 'svc', from: 'FAIL', to: 'PASS', since: ctx.draft.revision.commit }]);
});

/** Half-up to one decimal place, by integer arithmetic: the expected display of n/d. */
const pct = (n, d) => { const tenths = Math.floor((n * 2000 + d) / (2 * d)); return `${Math.floor(tenths / 10)}.${tenths % 10}%`; };

test('history records each earlier report\'s own level and rate, and the HTML shows them', (t) => {
  const ctx = setup(t);
  // One application, so every criterion scores 0 or 1 and a rate is passing over scored criteria.
  assert.equal(ctx.draft.inventory.filter((a) => a.selection !== 'not-selected').length, 1, 'fixture: one application');
  const general = TABLE.criteria;
  const hostedOnly = general.filter((c) => !reachable(c, new Set())).length;
  const dna = general.filter((c) => c.skip?.kind === 'does-not-apply').length;
  // Oldest: every criterion the audit can reach passes; only hosted-only ones stay skipped as unreachable.
  const strong = structuredClone(ctx.draft);
  for (const v of strong.verdicts) if (reachable(crit(v.criterion), new Set())) pass(v, crit(v.criterion), new Set());
  // Middle: the draft (everything FAIL or skipped) with only pr_templates passing; does-not-apply skips leave the rate.
  const expected = [
    ['2026-10-01T08:00:00.000Z', 5, pct(general.length - hostedOnly, general.length)],
    ['2026-10-02T08:00:00.000Z', 1, pct(1, general.length - dna)],
  ];
  assert.ok((general.length - hostedOnly) / general.length >= 0.8 && 1 / (general.length - dna) < 0.2, 'fixture: levels 5 and 1');
  assert.equal(finish(ctx, strong, expected[0][0]).ok, true);
  const middle = structuredClone(ctx.draft);
  pass(find(middle, 'pr_templates'), crit('pr_templates'), new Set());
  assert.equal(finish(ctx, middle, expected[1][0]).ok, true);
  // New: nothing passes, so neither earlier level nor rate equals the new one.
  const result = finish(ctx, ctx.draft, '2026-10-03T08:00:00.000Z');
  const json = readJson(result.paths.json);
  assert.deepEqual([json.scores.general.level, json.scores.general.rate.display], [1, '0.0%'], 'fixture: the new report');
  assert.deepEqual(json.earlierReports.map((e) => [e.finishedAt, e.level, e.rate]), expected);
  const html = readFileSync(result.paths.html, 'utf8');
  const at = html.indexOf('<h2 id="history">Earlier reports</h2>');
  assert.ok(at > 0, 'the HTML has an Earlier reports section');
  const rows = elementsOf(elementAt(html, html.indexOf('<table', at)), '<tr').slice(1).map((r) => textOf(r).trim());
  assert.equal(rows.length, 2, 'one row per earlier report');
  for (const [i, [at, level, rate]] of expected.entries()) {
    assert.equal(rows[i], `${at} ${json.earlierReports[i].reportId} ${ctx.draft.revision.commit.slice(0, 12)} ${TABLE.tableVersion} level ${level}, ${rate}`, `history row ${i}`);
  }
  const score = textOf(elementAt(html, html.indexOf('<p class="score">')));
  assert.ok(score.includes('Level 1 of 5') && score.includes('0.0% of criteria pass'), `this report's own score: ${score}`);
});

test('changes name the earlier report\'s revision, not the new one\'s', (t) => {
  const ctx = setup(t);
  const a = ctx.draft.revision.commit;
  assert.equal(finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z').ok, true);
  // A second commit that leaves the inventory unchanged, assessed afresh.
  const b = commit(ctx.repo, { 'notes.txt': 'x\n' }, 'second');
  const atB = reportFor(ctx.repo).report;
  assert.equal(atB.revision.commit, b, 'fixture: the new draft is on commit B');
  assert.notEqual(a, b);
  const result = finish(ctx, withTemplatePassing(atB), '2026-10-02T08:00:00.000Z', { tree: gitTree(ctx.repo) });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.deepEqual(json.earlierReports.map((e) => [e.revision, e.comparable]), [[a, true]], 'two commits are comparable');
  assert.deepEqual(json.changes, [{ criterion: 'pr_templates', app: null, from: 'FAIL', to: 'PASS', since: a }]);
});

test('a secret-shaped methodology value does not make the same assessment incomparable with itself', (t) => {
  // Earlier reports on disk are redacted; the new one must be compared in the
  // same redacted form, or history and the index disagree.
  const ctx = setup(t);
  const draft = withTemplatePassing(ctx.draft);
  draft.audit = { ...draft.audit, verification: { ci: 'https://ci.example.com/job?token=abcdef123456', mirror: 'https://gitlab-ci-token:glcbt-abcdef123456@gitlab.example.com/org/repo' } };
  const first = finish(ctx, draft, '2026-10-01T08:00:00.000Z');
  assert.equal(first.ok, true, JSON.stringify(first.errors));
  const later = structuredClone(draft);
  fail(find(later, 'pr_templates'), crit('pr_templates'), new Set());
  const result = finish(ctx, later, '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.ok(!JSON.stringify(json).includes('abcdef123456'), 'the secrets are redacted');
  assert.deepEqual(json.earlierReports.map((e) => e.comparable), [true]);
  assert.deepEqual(json.changes, [{ criterion: 'pr_templates', app: null, from: 'PASS', to: 'FAIL', since: ctx.draft.revision.commit }]);
  const index = readJson(result.index.json);
  const entries = Array.isArray(index) ? index : index.reports ?? index.entries;
  assert.deepEqual(entries.map((e) => e.comparable), [true, true], 'the index agrees with the report');
});

test('changes are computed against the most recent comparable report, not an older one', (t) => {
  const ctx = setup(t);
  const set = (draft, results) => {
    const copy = structuredClone(draft);
    for (const [id, result] of Object.entries(results)) (result === 'PASS' ? pass : fail)(find(copy, id), crit(id), new Set());
    return copy;
  };
  // pr_templates: FAIL, PASS, PASS (changed only since the oldest); agents_md: FAIL, PASS, FAIL (changed only since the middle).
  assert.equal(finish(ctx, set(ctx.draft, { pr_templates: 'FAIL', agents_md: 'FAIL' }), '2026-10-01T08:00:00.000Z').ok, true);
  assert.equal(finish(ctx, set(ctx.draft, { pr_templates: 'PASS', agents_md: 'PASS' }), '2026-10-02T08:00:00.000Z').ok, true);
  const result = finish(ctx, set(ctx.draft, { pr_templates: 'PASS', agents_md: 'FAIL' }), '2026-10-03T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(readJson(result.paths.json).changes, [{ criterion: 'agents_md', app: null, from: 'PASS', to: 'FAIL', since: ctx.draft.revision.commit }]);
});

test('earlier reports are ordered by finish time, not by directory name', (t) => {
  const ctx = setup(t);
  const first = finish(ctx, withTemplatePassing(ctx.draft), '2026-10-01T08:00:00.000Z');
  const second = finish(ctx, ctx.draft, '2026-10-02T08:00:00.000Z');
  // Names that sort opposite to the finish times.
  const sha = ctx.draft.revision.commit.slice(0, 8);
  const late = `readiness-20261009T000000Z-${sha}`;
  const early = `readiness-20261001T000000Z-${sha}`;
  renameSync(first.dir, join(ctx.out, late));
  renameSync(second.dir, join(ctx.out, early));
  assert.deepEqual(reportsIn(ctx.out).sort(), [early, late], 'fixture: the later report sorts first by name');
  const result = finish(ctx, ctx.draft, '2026-10-03T08:00:00.000Z');
  const json = readJson(result.paths.json);
  assert.deepEqual(json.earlierReports.map((e) => e.finishedAt), ['2026-10-01T08:00:00.000Z', '2026-10-02T08:00:00.000Z']);
  // The most recent is the 2 October report, where pr_templates already failed: no change.
  assert.deepEqual(json.changes, []);
});

test('a symlinked repository path cannot hide that the output is inside it', (t) => {
  const ctx = setup(t);
  const link = join(mkdtempSync(join(tmpdir(), 'readiness-link-')), 'repo');
  nodeFs.symlinkSync(ctx.repo, link);
  t.after(() => rmSync(dirname(link), { recursive: true, force: true }));
  const at = '2026-10-01T08:00:00.000Z';
  const name = `readiness-20261001T080000Z-${ctx.draft.revision.commit.slice(0, 8)}`;
  const tree = { ...ctx.tree, files: [...ctx.tree.files, `reports/${name}/readiness.html`] };
  const result = finishReport({ draft: ctx.draft, table: TABLE, tree, outDir: join(ctx.repo, 'reports'), repoRoot: link, now: clock(at) });
  assert.equal(result.ok, false, 'the repository named through a link, the output through its real path');
  assert.ok(result.errors.some((e) => e.includes(`reports/${name}/readiness.html`)), result.errors.join(' | '));
});

test('an earlier report whose fields have the wrong types cannot block a later finish', (t) => {
  const ctx = setup(t);
  const first = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
  assert.equal(first.ok, true);
  const bad = readJson(first.paths.json);
  const unprintable = { toString: 1 }; // String() throws on this
  bad.revision.commit = unprintable;
  bad.finishedAt = unprintable;
  bad.tableVersion = unprintable;
  bad.scores.general.level = unprintable;
  bad.verdicts[0].result = unprintable;
  bad.verdicts[1].criterion = unprintable;
  writeFileSync(first.paths.json, JSON.stringify(bad));
  const later = withTemplatePassing(ctx.draft);
  const result = finish(ctx, later, '2026-10-02T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const [entry] = readJson(result.paths.json).earlierReports;
  assert.deepEqual([entry.revision, entry.finishedAt, entry.tableVersion, entry.level], [null, null, null, null]);
});

test('an unreadable output directory is an error line, never a throw', (t) => {
  const ctx = setup(t);
  const fs = { ...nodeFs, readdirSync: () => { const e = new Error('EACCES: permission denied, scandir'); e.code = 'EACCES'; throw e; } };
  let result;
  assert.doesNotThrow(() => { result = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z', { fs }); });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /EACCES/);
});

for (const [name, damage] of [['a null verdict', (b) => { b.verdicts = [null]; }], ['audit roots that are not a list', (b) => { b.audit.roots = 5; }]]) {
  test(`an earlier report with ${name} is unreadable, and the finish succeeds`, (t) => {
    const ctx = setup(t);
    const first = finish(ctx, ctx.draft, '2026-10-01T08:00:00.000Z');
    const broken = readJson(first.paths.json);
    damage(broken);
    writeFileSync(first.paths.json, JSON.stringify(broken));
    const result = finish(ctx, ctx.draft, '2026-10-02T08:00:00.000Z');
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(readJson(result.paths.json).earlierReports.map((e) => e.unreadable), [true]);
  });
}

test('an output directory reached through a link into the repository is caught', (t) => {
  const ctx = setup(t);
  const link = join(mkdtempSync(join(tmpdir(), 'readiness-link-')), 'repo');
  nodeFs.symlinkSync(ctx.repo, link);
  t.after(() => rmSync(dirname(link), { recursive: true, force: true }));
  const name = `readiness-20261001T080000Z-${ctx.draft.revision.commit.slice(0, 8)}`;
  const tree = { ...ctx.tree, files: [...ctx.tree.files, `reports/${name}/readiness.html`] };
  const result = finishReport({ draft: ctx.draft, table: TABLE, tree, outDir: join(link, 'reports'), repoRoot: ctx.repo, now: clock('2026-10-01T08:00:00.000Z') });
  assert.equal(result.ok, false, 'the output named through a link, the repository through its own path');
});

const SKILL = fileURLToPath(new URL('../../skills/agent-readiness/', import.meta.url));

test('the helper imports from a stdin script, where argv[1] is "-"', () => {
  const entry = pathToFileURL(join(SKILL, 'scripts', 'readiness.mjs')).href;
  const run = spawnSync(process.execPath, ['--input-type=module', '-'], { input: `import { TABLE } from ${JSON.stringify(entry)}; console.log(TABLE.tableVersion);`, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), TABLE.tableVersion);
});

test('run as the command, a criteria table that does not load is one error line and exit 1', (t) => {
  const copy = mkdtempSync(join(tmpdir(), 'readiness-skill-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  nodeFs.cpSync(join(SKILL, 'scripts'), join(copy, 'scripts'), { recursive: true });
  nodeFs.mkdirSync(join(copy, 'references'));
  writeFileSync(join(copy, 'references', 'criteria.json'), '{ "tableVersion": "2.0", "criteria": [');
  const run = spawnSync(process.execPath, [join(copy, 'scripts', 'readiness.mjs'), 'report', 'd.json', '--repo', copy, '--out', join(copy, 'out')], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  const lines = run.stderr.trim().split('\n');
  assert.equal(lines.length, 1, run.stderr);
  assert.match(lines[0], /^cannot load the skill's criteria table: /);
});
