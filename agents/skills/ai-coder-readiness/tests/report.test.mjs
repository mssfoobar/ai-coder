// The report record (spec: Portable local reports, Comparable results): the
// assessed revision, one-line verdict summaries, and comparing two commits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TABLE, compareReports, gitTree, renderHtml, renderMarkdown, scoreReport, validateReport } from '../scripts/readiness.mjs';
import { AUDIT, asFinished, assertValid, commit, committedRepo, complete, crit, errorsOf, fail, find, REPO_FILES as FILES, reportFor, rescore, scenario, textOf } from './helpers.mjs';


scenario('Report records its revision', (t) => {
  const repo = committedRepo(FILES);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const a = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const ctx = reportFor(repo);
  assert.deepEqual(ctx.report.revision, { commit: a, clean: true });
  assert.equal(errorsOf(ctx), '', 'valid against the checkout at A');
  // Commit B leaves the inventory and history unchanged: only a root note.
  const b = commit(repo, { 'notes.txt': 'x\n' }, 'second');
  const atB = { ...ctx, tree: gitTree(repo) };
  const errors = validateReport(atB.report, { table: TABLE, tree: atB.tree }).errors;
  // It names B's commit, the checkout's, and not the draft's value (A).
  assert.ok(errors.some((e) => e.includes(b) && !e.includes(a)), `validation against B names its commit: ${errors.join(' | ')}`);
  // Control: the mechanics alone would not have caught it.
  assert.ok(!errors.some((e) => /inventory|history /.test(e)), 'nothing but the revision differs at B');
});

scenario('Assessed working tree differs from its commit', (t) => {
  const repo = committedRepo(FILES);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, 'README.md'), '# changed but not committed\n');
  const ctx = reportFor(repo);
  assert.equal(ctx.report.revision.clean, false);
  assert.equal(errorsOf(ctx), '');
  assert.match(renderMarkdown(asFinished(ctx.report, TABLE), { table: TABLE }), /tree differed from the commit/);
  const text = textOf(renderHtml(asFinished(ctx.report, TABLE), { table: TABLE }));
  assert.ok(text.includes('tree differed from the commit'), 'the HTML says so');
  assert.ok(!text.includes('clean tree'), 'and never calls it clean');
});

scenario('Verdict summary required', () => {
  const ctx = complete();
  const v = find(ctx.report, 'pr_templates');
  for (const bad of [undefined, '', '   ', 'two\nlines', 'cr\rhere', 'line sep', 'para sep']) {
    if (bad === undefined) delete v.summary;
    else v.summary = bad;
    assert.match(errorsOf(ctx), /pr_templates \(repository\): (needs a one-line summary|summary must be one line)/, JSON.stringify(bad));
  }
  v.summary = 'a pull request template is tracked';
  assert.equal(errorsOf(ctx), '');
});

scenario('Reports of two commits', () => {
  const a = complete().report;
  const b = complete().report;
  a.revision = { commit: 'a'.repeat(40), clean: true };
  b.revision = { commit: 'b'.repeat(40), clean: true };
  fail(find(b, 'pr_templates'), crit('pr_templates'));
  b.scores = scoreReport(b, TABLE);
  const cmp = compareReports(a, b);
  assert.equal(cmp.equivalent, true);
  assert.deepEqual(cmp.revisions, { left: 'a'.repeat(40), right: 'b'.repeat(40) });
  assert.equal(cmp.delta.general.fail, 1);
  // Control: a methodology difference is still caught alongside the revisions.
  const c = complete({ audit: AUDIT }).report;
  c.revision = { commit: 'c'.repeat(40), clean: true };
  assert.equal(compareReports(a, c).equivalent, false);
  void rescore;
});

test('the order of audit roots, exclusions and hosted systems is not a methodology difference', () => {
  const a = complete().report;
  const b = structuredClone(a);
  b.audit.hosted.reverse();
  assert.ok(a.audit.hosted.length >= 2, 'fixture: at least two hosted systems to reorder');
  assert.equal(compareReports(a, b).equivalent, true, 'the same set in another order');
  const c = structuredClone(a);
  c.audit.hosted = c.audit.hosted.slice(1);
  assert.equal(compareReports(a, c).equivalent, false, 'control: a different set is still a difference');
  const d = structuredClone(a);
  d.audit.roots = ['.', 'apps'];
  const e = structuredClone(d);
  e.audit.roots = ['apps', '.'];
  assert.equal(compareReports(d, e).equivalent, true, 'roots too');
  const f = structuredClone(a);
  f.audit.exclusions = ['vendor', 'third_party'];
  const g = structuredClone(f);
  g.audit.exclusions = ['third_party', 'vendor'];
  assert.equal(compareReports(f, g).equivalent, true, 'exclusions too');
  const h = structuredClone(a);
  h.audit.hosted = h.audit.hosted.map((x) => (x.kind === 'forge' ? { ...x, instance: 'https://github.com/other/repo' } : x));
  assert.equal(compareReports(a, h).equivalent, false, 'the same kind at another instance is a different system');
});

test('finishedAt must be an ISO-8601 UTC timestamp', () => {
  const ctx = complete();
  for (const bad of ['2026-10-01 08:00', '2026-10-01T08:00:00+08:00', '2026-10-01T08:00:00', 'yesterday', 1759305600000]) {
    ctx.report.finishedAt = bad;
    assert.match(errorsOf(ctx), /finishedAt must be an ISO-8601 UTC timestamp/, JSON.stringify(bad));
  }
  for (const good of ['2026-10-01T08:00:00Z', '2026-10-01T08:00:00.000Z', null]) {
    ctx.report.finishedAt = good;
    assert.equal(errorsOf(ctx), '', JSON.stringify(good));
  }
});

// ── validation: revision and finish shape ───────────────────────────────────

test('a report cannot relabel a dirty tree clean, nor a clean tree dirty', () => {
  const ctx = complete();
  ctx.tree.revision = { commit: 'a'.repeat(40), clean: false };
  ctx.report.revision = { commit: 'a'.repeat(40), clean: false };
  assertValid(ctx);
  ctx.report.revision.clean = true;
  assert.match(errorsOf(ctx), /revision: the report says the tree was clean, but the checkout is not clean/);
  ctx.tree.revision.clean = true;
  ctx.report.revision.clean = false;
  assert.match(errorsOf(ctx), /revision: the report says the tree was not clean, but the checkout is clean/);
});

test('a report with no revision object is rejected, not rendered into a crash', () => {
  for (const bad of [undefined, null, 'c0ffee', ['a']]) {
    const ctx = complete();
    if (bad === undefined) delete ctx.report.revision; else ctx.report.revision = bad;
    assert.match(errorsOf(ctx), /revision must record the assessed commit/, JSON.stringify(bad));
  }
});

test('finishedAt is anchored at both ends, and history fields must be lists of objects', () => {
  const ctx = complete();
  for (const bad of ['x2026-10-01T08:00:00Z', '2026-10-01T08:00:00Zjunk']) {
    ctx.report.finishedAt = bad;
    assert.match(errorsOf(ctx), /finishedAt must be an ISO-8601 UTC timestamp/, bad);
  }
  ctx.report.finishedAt = null;
  for (const field of ['earlierReports', 'changes']) {
    for (const bad of [{}, 'x', [1], [null]]) {
      const c = complete();
      c.report[field] = bad;
      assert.ok(errorsOf(c).includes(`${field} must be a list of objects`), `${field} = ${JSON.stringify(bad)}`);
    }
  }
});
