// Criteria with parts (table 1.1): a criterion merged from several practices
// passes when any part holds, and its PASS names the parts that are missing.
// The to-do list keeps such a pass open, naming each missing part.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TABLE, checkTable, renderHtml, renderMarkdown, scoreReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { renderCriteria } from '../../skills/agent-readiness/scripts/lib/criteria-md.mjs';
import { schemaErrors } from '../../skills/agent-readiness/scripts/lib/schema.mjs';
import { START_HERE_PROPOSED, STATE_WORD, stateOf, todoList, todoSummary } from '../../skills/agent-readiness/scripts/lib/todo.mjs';
import { asFinished, assertValid, complete, crit, decode, errorsOf, fail, find, rescore, textOf } from './helpers.mjs';

const P2 = 'secrets_kept_out.p2';
const partText = (id) => TABLE.criteria.flatMap((c) => c.parts ?? []).find((p) => p.id === id).text;
const render = (ctx) => {
  const finished = asFinished(ctx.report, ctx.table);
  return { md: renderMarkdown(finished, { table: ctx.table }), html: renderHtml(finished, { table: ctx.table }) };
};

/** A complete report whose secrets_kept_out PASS misses part 2, and whose lint_format PASS on svc misses part 1. */
function withGaps() {
  const ctx = complete();
  find(ctx.report, 'secrets_kept_out').missing = [P2];
  find(ctx.report, 'lint_format', 'svc').missing = ['lint_format.p1'];
  return rescore(ctx);
}

/** Table 1.0's shape: no parts, the start-here order a proposal. */
function tableWithoutParts() {
  const plain = JSON.parse(JSON.stringify(TABLE));
  for (const c of plain.criteria) delete c.parts;
  return checkTable({ ...plain, tableVersion: '1.0', startHere: { ...plain.startHere, status: 'proposed' } });
}

test('a PASS of a criterion with parts names the parts that are missing, an empty list when none is', () => {
  assertValid(complete());
  assertValid(withGaps());
});

test('a PASS of a criterion with parts that does not say which parts are missing is refused', () => {
  const ctx = complete();
  delete find(ctx.report, 'secrets_kept_out').missing;
  assert.match(errorsOf(ctx), /secrets_kept_out \(repository\): a PASS of secrets_kept_out lists the parts that are missing in missing, an empty list when none is/);
});

test('missing names only parts of its criterion, each once, never all of them, and only on a PASS', () => {
  const cases = [
    ['an unknown part', (r) => { find(r, 'secrets_kept_out').missing = ['secrets_kept_out.p9']; }, /secrets_kept_out \(repository\): missing\[0\] is not a part of secrets_kept_out/],
    ["another criterion's part", (r) => { find(r, 'secrets_kept_out').missing = ['lint_format.p1']; }, /secrets_kept_out \(repository\): missing\[0\] is not a part of secrets_kept_out/],
    ['a repeated part', (r) => { find(r, 'secrets_kept_out').missing = [P2, P2]; }, /secrets_kept_out \(repository\): missing\[1\] repeats a part/],
    ['every part', (r) => { find(r, 'secrets_kept_out').missing = crit('secrets_kept_out').parts.map((p) => p.id); }, /secrets_kept_out \(repository\): a PASS with every part missing is a FAIL/],
    ['a criterion without parts', (r) => { find(r, 'type_check', 'svc').missing = []; }, /type_check \(svc\): missing is only for a criterion with parts/],
    ['a FAIL', (r) => { const v = find(r, 'secrets_kept_out'); fail(v, crit('secrets_kept_out')); v.missing = [P2]; }, /secrets_kept_out \(repository\): missing is only for a PASS/],
  ];
  for (const [name, edit, error] of cases) {
    const ctx = complete();
    edit(ctx.report);
    rescore(ctx);
    assert.match(errorsOf(ctx), error, name);
  }
  // A shape error, which the renderers rely on too.
  const ctx = complete();
  find(ctx.report, 'secrets_kept_out').missing = 'secrets_kept_out.p2';
  assert.match(errorsOf(ctx), /verdicts\[\d+\]: missing must be a list of part ids/);
});

test('a PASS with missing parts scores as a pass', () => {
  const ctx = withGaps();
  assert.deepEqual(scoreReport(ctx.report, ctx.table), scoreReport(complete().report, ctx.table));
});

test('a criterion whose passes miss parts is open: Done, parts missing', () => {
  assert.equal(STATE_WORD.gaps, 'Done, parts missing');
  const pass = { result: 'PASS' };
  const gap = { result: 'PASS', missing: ['x.p1'] };
  assert.equal(stateOf([pass, { ...pass, missing: [] }]), 'pass', 'an empty missing list is done');
  assert.equal(stateOf([pass, gap]), 'gaps');
  assert.equal(stateOf([gap, { result: 'SKIP', skip: { kind: 'does-not-apply' } }]), 'gaps');
  assert.equal(stateOf([gap, { result: 'FAIL' }]), 'partial', 'a fail outweighs a gap');
  assert.equal(stateOf([gap, { result: 'SKIP', skip: { kind: 'unreachability' } }]), 'nc', 'not checked outweighs a gap');
  const ctx = withGaps();
  const todo = todoList(ctx.report, ctx.table);
  const secrets = todo.startHere.items.find((i) => i.criterion === 'secrets_kept_out');
  assert.equal(secrets.state, 'gaps');
  assert.deepEqual(secrets.gaps, [{ app: null, missing: [{ id: P2, n: 2, text: partText(P2) }] }]);
  assert.equal(todo.startHere.open, 1, 'the start-here item with a missing part is open');
  assert.deepEqual(todo.groups.flatMap((g) => g.items.map((i) => [i.criterion, i.state])), [['lint_format', 'gaps']]);
  assert.equal(todoSummary(todo), '1 of 7 start-here items is open; 1 other criterion is open.');
});

test('both renderings name each missing part, for each application, in the to-do list and in the entry', () => {
  const { md, html } = render(withGaps());
  const mdText = decode(md).replace(/\\(.)/g, '$1');
  const todoMd = mdText.slice(mdText.indexOf('## Start here'), mdText.indexOf('## Scores'));
  assert.ok(todoMd.includes(`**${crit('secrets_kept_out').title}** (secrets_kept_out): Done, parts missing`), todoMd);
  assert.ok(todoMd.includes(`Part 2 missing: ${partText(P2)}`), 'the start-here item names the missing part');
  assert.ok(todoMd.includes(`svc: Part 1 missing: ${partText('lint_format.p1')}`), 'an application item names its application');
  const verdicts = mdText.slice(mdText.indexOf('## Verdicts'));
  assert.ok(verdicts.includes(`Part 2 missing: ${partText(P2)}`), 'the entry says it too');
  const page = textOf(html);
  const todoHtml = page.slice(page.indexOf('Start here'), page.indexOf('Open items in detail'));
  assert.ok(todoHtml.includes('Done, parts missing'), todoHtml);
  assert.ok(todoHtml.includes(`Part 2 missing: ${partText(P2)}`) && todoHtml.includes(`svc : Part 1 missing: ${partText('lint_format.p1')}`), todoHtml);
  const results = page.slice(page.indexOf('Open items in detail'));
  assert.ok(results.includes('Pass, parts missing'), 'the criterion row in the results');
  // Text as read: code spans lose their backticks, and spacing is not compared.
  const bare = (t) => t.replace(/[`\s]/g, '');
  for (const p of crit('secrets_kept_out').parts) assert.ok(bare(results).includes(bare(p.text)), `the results list part ${p.id}`);
});

test('a report on a table without parts (table 1.0) validates without missing, refuses it, and says its order is a proposal', () => {
  const table = tableWithoutParts();
  const ctx = complete({ table });
  assert.equal(find(ctx.report, 'secrets_kept_out').missing, undefined, 'fixture: no missing on a table without parts');
  assertValid(ctx);
  const { md, html } = render(ctx);
  for (const text of [md, html]) {
    assert.equal(decode(text).split(START_HERE_PROPOSED).length - 1, 1, 'the proposal sentence, once');
    assert.equal(text.includes('parts missing'), false);
  }
  find(ctx.report, 'secrets_kept_out').missing = [];
  assert.match(errorsOf(ctx), /secrets_kept_out \(repository\): missing is only for a criterion with parts/);
});

test('a report finished on table 1.0 still renders with the bundled table: by identifier only, with its score, open items and what passed, and no script', () => {
  const old = tableWithoutParts();
  const ctx = complete({ table: old });
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  rescore(ctx);
  const finished = asFinished(ctx.report, old);
  assert.equal(finished.tableVersion, '1.0', 'fixture: a table 1.0 report');
  const md = renderMarkdown(finished, { table: TABLE });
  const html = renderHtml(finished, { table: TABLE });
  assert.ok(decode(md).includes(`This report used criteria table 1.0, not ${TABLE.tableVersion}`), 'markdown: the note');
  const page = textOf(html);
  assert.ok(page.includes(`This report used criteria table 1.0, not ${TABLE.tableVersion}`), 'html: the note');
  assert.ok(html.includes('<h2 id="score">Score</h2>') && html.includes('<h2 id="results">') && html.includes('<h2 id="done">'), 'html: score, open items and what passed');
  assert.ok(html.slice(html.indexOf('<h2 id="results">'), html.indexOf('<h2 id="done">')).includes('<code>pr_templates</code>'), 'html: the failing criterion is open, by its id');
  assert.equal(/<script\b/i.test(html), false, 'html: no script');
});

test('the criteria rendering lists each part under its criterion', () => {
  const out = renderCriteria(TABLE);
  const at = out.indexOf('(`secrets_kept_out`)');
  const section = out.slice(at, out.indexOf('\n#### ', at));
  assert.ok(section.includes('- Parts:'), section);
  for (const p of crit('secrets_kept_out').parts) assert.ok(section.includes(`  - \`${p.id}\`: ${p.text}`), p.id);
  assert.equal(out.includes('`parts`:'), false, 'not dumped as JSON');
});

test('the published schema describes missing as a list of part ids', () => {
  const finished = asFinished(withGaps().report);
  // Only the verdicts are compared: the fixture is not a finished report (it has no spot-check).
  assert.deepEqual(schemaErrors(finished).filter((e) => e.startsWith('/verdicts')), [], 'a report with missing parts conforms');
  const bad = JSON.parse(JSON.stringify(finished));
  find(bad, 'secrets_kept_out').missing = [3];
  assert.ok(schemaErrors(bad).some((e) => /\/verdicts\/\d+\/missing\/0: must be string/.test(e)), schemaErrors(bad).join('\n'));
});
