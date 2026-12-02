// Verdicts explained in plain words: both renderings take each entry's words
// from one view model (scripts/lib/ways.mjs). The Markdown numbers each way by
// its position in the table; the HTML lists the ways in that order, each with
// its status, where its evidence is, its id and the table's wording. The result
// word carries the result: a sentence says only what it can't.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TABLE, checkTable, renderHtml, renderMarkdown } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { explain, plainSentence } from '../../skills/agent-readiness/scripts/lib/ways.mjs';
import { AUDIT, WIDE, asFinished, complete, crit, decode, elementAt, elementsOf, elementWith, fail, find, miniTable, pageOf, rescore, scenario, skip, textOf } from './helpers.mjs';

const render = (ctx, table = ctx.table) => {
  const report = asFinished(ctx.report, ctx.table);
  return { md: renderMarkdown(report, { table }), html: renderHtml(report, { table }) };
};

/** A Markdown cell's text: escapes removed and character references decoded. */
const unmd = (s) => decode(s.replace(/\\(.)/g, '$1'));

/** The Detail cell of an entry's row in the Markdown's Verdicts table. */
function mdDetail(md, criterion, app = null) {
  const line = md.split('\n').find((l) => l.startsWith(`| ${criterion} | ${app ?? ''} | `));
  assert.ok(line, `a Markdown row for ${criterion} ${app ?? ''}`);
  const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
  return unmd(cells[3]);
}

const squash = (t) => t.replace(/\s+/g, '');
const oneSpace = (t) => t.replace(/\s+/g, ' ').trim();
/** The Results by category section. */
/** Every criterion's fold: the open ones, then what passed. */
const resultsOf = (html) => html.slice(html.indexOf('<h2 id="results">'), html.indexOf('<h2 id="applications">'));
/** A criterion's fold in the HTML. */
function foldOf(html, criterion) {
  const at = html.indexOf(`<summary id="c-${criterion}"`);
  assert.ok(at >= 0, `a fold for ${criterion}`);
  return elementAt(html, html.lastIndexOf('<details', at));
}
/** An entry in its criterion's fold: the only one of a repository criterion, or the application's. */
function htmlEntry(html, criterion, app = null) {
  const fold = foldOf(html, criterion);
  const at = fold.indexOf(app === null ? '<li>' : `<li><code>${app}</code> `);
  assert.ok(at >= 0, `an entry for ${criterion} ${app ?? ''}`);
  return elementAt(fold, at);
}
/** The entry's result word, on its badge. */
const badgeOf = (entry) => textOf(elementWith(entry, 'class="badge ')).trim();
/** The entry's sentences, in order: its line, then its detail. Empty when the result word says it all. */
const sentencesOf = (entry) => { const at = entry.indexOf('<ul>'); return elementsOf(at < 0 ? entry : entry.slice(0, at), '<p').map((p) => oneSpace(textOf(p))); };
const verdictOf = (entry) => sentencesOf(entry).join(' ');
/** Each way of an entry, as its visible text: "Met · in the repository x.d1 : what was found, then the table's wording". */
const wayItems = (entry) => { const at = entry.indexOf('<ul>'); return at < 0 ? [] : elementsOf(elementAt(entry, at), '<li').map((li) => oneSpace(textOf(li))); };
const statusOf = (t) => /^(Met|Not met|Not needed|Not checked(?: \([a-z ]+\))?) · /.exec(t)?.[1];
/** Table wording as a reader sees it: the backticks that mark code are not shown. */
const shown = (s) => s.replaceAll('`', '');

/** Every id in the document is unique, and every href is a fragment naming one of them. */
function assertLinksResolve(markup, name) {
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `${name}: ids are unique: ${ids.filter((x, i) => ids.indexOf(x) !== i).join(', ')}`);
  const hrefs = [...markup.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]);
  for (const href of hrefs) {
    assert.ok(href.startsWith('#'), `${name}: href ${href}`);
    assert.ok(ids.includes(href.slice(1)), `${name}: href ${href} resolves`);
  }
  return hrefs.length;
}

// A verdict rewritten by hand; `missing` belongs to a PASS of a criterion with parts, so any other result drops it.
const set = (v, patch) => { Object.assign(v, { overrides: [], skip: null, checked: [], ...patch }); if (v.result !== 'PASS') delete v.missing; return v; };
const OLD_WORDS = [/Disjunct \d/, /\bHOLDS\b|\bNOT MET\b/, /Way \d+ of \d+/, /Not assessed/, /Summary of evidence/, /Evidence found/, /Reason not checked/, /Override applies/, /criterion passed because|criterion failed because|criterion was not checked because/];

/**
 * Sentences that restate what the result word and the ways' statuses show. None
 * may appear in an entry, in either rendering, in any state.
 */
const RESTATED = [
  /\bPassed\./, /\bFailed\./, /Its only way to pass is/, /of its [a-z0-9]+ ways (?:is|are) met/, /\b(?:Neither|None|Both|All [a-z0-9]+) of its\b/,
  /Because one is enough/, /wasn't needed|weren't needed/, /listed with what was found/, /shows what was found/,
  /isn't counted in the pass rate/, /counts as not passing/, /counts? as not met/, /couldn't be checked, so/, /nothing was checked/,
  /in the repository first/, /Why it wasn't checked/, /To check (?:it|them)/, /always fails? the criterion:/, /so the assessment couldn't read/,
  /without wording or numbers/, /This result/, /The result counts/,
];
/** Every entry's sentences in the Markdown (its Detail cells) and in the HTML (each entry's own paragraphs). */
function entrySentences(md, html) {
  const cells = md.split('\n').filter((l) => /^\| [a-z0-9_]+ \| /.test(l) && !l.startsWith('| Criterion ')).map((l) => unmd(l.split(/(?<!\\)\|/)[4] ?? ''));
  const lines = elementsOf(resultsOf(html), '<p').filter((p) => p.startsWith('<p>')).map((p) => textOf(p));
  return [...cells, ...lines].join('\n');
}
function assertNothingRestated(md, html, name) {
  const said = entrySentences(md, html);
  for (const re of RESTATED) assert.equal(re.test(said), false, `${name}: no ${re} in ${said.match(new RegExp(`.{0,60}${re.source}.{0,60}`))?.[0]}`);
}

/** A small table whose first criterion has the given ways (and overrides); the rest as miniTable makes them. */
function tableWith(id, disjuncts, extra = {}) {
  const table = miniTable([[id], ['other']]);
  Object.assign(table.criteria[0], { disjuncts, ...extra });
  return checkTable(table);
}

scenario('Way numbered by its position in the table', () => {
  // An earlier way was removed from the table: the first way is .d2.
  const table = tableWith('review', [
    { id: 'review.d2', text: 'A ruleset on the default branch requires an approval.', where: 'hosted', system: 'forge' },
    { id: 'review.d3', text: 'Each of the last five merged pull requests has an approving review.', where: 'hosted', system: 'forge' },
  ]);
  const ctx = complete({ table });
  set(find(ctx.report, 'review'), { result: 'PASS', summary: 'the ruleset requires an approval', disjuncts: [{ id: 'review.d2', holds: true, found: 'ruleset main requires one approval' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  assert.equal(mdDetail(md, 'review'), '1. Met · in the forge settings · review.d2. Found: ruleset main requires one approval. 2. Not needed · in pull requests · review.d3.');
  const entry = htmlEntry(html, 'review');
  assert.equal(verdictOf(entry), '', 'the result word and the statuses say it: no sentence');
  assert.deepEqual(wayItems(entry), [
    'Met · in the forge settings review.d2 : ruleset main requires one approval A ruleset on the default branch requires an approval.',
    'Not needed · in pull requests review.d3 Each of the last five merged pull requests has an approving review.',
  ], 'the ways in table order, each with its status, where its evidence is, its id, what was found and the table\'s wording');
  for (const [name, out] of [['markdown', unmd(md)], ['html', textOf((html))]]) {
    for (const re of OLD_WORDS) assert.equal(re.test(out), false, `${name}: no ${re}`);
  }
});

scenario('A pass has no sentence', () => {
  const ctx = complete();
  const r = ctx.report;
  set(find(r, 'pr_templates'), { result: 'PASS', summary: 'has a template', disjuncts: [{ id: 'pr_templates.d1', holds: true, found: 'a template is tracked' }] });
  set(find(r, 'test_isolation', 'svc'), { result: 'PASS', summary: 'isolated', disjuncts: [{ id: 'test_isolation.d1', holds: true, found: 'one' }, { id: 'test_isolation.d2', holds: true, found: 'two' }] });
  set(find(r, 'ownership_documented'), { result: 'PASS', summary: 'owned', disjuncts: ['d1', 'd2', 'd3'].map((k) => ({ id: `ownership_documented.${k}`, holds: true, found: `found ${k}` })) });
  set(find(r, 'large_file_detection'), { result: 'PASS', summary: 'checked', disjuncts: [{ id: 'large_file_detection.d1', holds: true, found: 'a' }, { id: 'large_file_detection.d3', holds: true, found: 'c' }] });
  set(find(r, 'test_isolation', 'web'), { result: 'PASS', summary: 'isolated', disjuncts: [{ id: 'test_isolation.d2', holds: true, found: 'two' }] });
  set(find(r, 'flaky_test_detection', 'svc'), { result: 'PASS', summary: 'retries', disjuncts: [{ id: 'flaky_test_detection.d2', holds: true, found: 'retry configured' }] });
  set(find(r, 'flaky_test_detection', 'web'), { result: 'PASS', summary: 'retries', disjuncts: [{ id: 'flaky_test_detection.d1', holds: false, found: 'no quarantine list' }, { id: 'flaky_test_detection.d2', holds: true, found: 'retry configured' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  assert.deepEqual(['pr_templates', 'test_isolation', 'ownership_documented', 'large_file_detection', 'flaky_test_detection'].map((id) => crit(id).disjuncts.length), [1, 2, 3, 3, 4], 'fixture: criteria with one to four ways (if the table changed, choose others)');
  // One way, both ways, all three, two of three, one of two, one of four with the others not recorded, one of four beside one not met.
  const cases = [['pr_templates', null], ['test_isolation', 'svc'], ['ownership_documented', null], ['large_file_detection', null], ['test_isolation', 'web'], ['flaky_test_detection', 'svc'], ['flaky_test_detection', 'web']];
  for (const [criterion, app] of cases) {
    assert.match(mdDetail(md, criterion, app), /^1\. /, `markdown ${criterion} ${app ?? ''}: the Detail cell starts with the first way`);
    const entry = htmlEntry(html, criterion, app);
    assert.deepEqual(sentencesOf(entry), [], `html ${criterion} ${app ?? ''}: no sentence`);
    assert.equal(badgeOf(entry), 'Pass', `html ${criterion}: the result word says it`);
  }
  assert.deepEqual(wayItems(htmlEntry(html, 'flaky_test_detection', 'svc')).map(statusOf), ['Not needed', 'Met', 'Not needed', 'Not needed']);
  assert.deepEqual(wayItems(htmlEntry(html, 'flaky_test_detection', 'web')).map(statusOf), ['Not met', 'Met', 'Not needed', 'Not needed']);
  assert.match(wayItems(htmlEntry(html, 'flaky_test_detection', 'web'))[0], /flaky_test_detection\.d1 : no quarantine list /, 'a way recorded and not met keeps its finding');
  assertNothingRestated(md, html, 'passes');
});

scenario("A way's finding that only repeats the summary is not shown again", () => {
  const ctx = complete();
  const r = ctx.report;
  set(find(r, 'pr_templates'), { result: 'PASS', summary: 'A template is tracked.', disjuncts: [{ id: 'pr_templates.d1', holds: true, found: 'A template  is tracked' }] });
  set(find(r, 'secrets_kept_out'), { result: 'FAIL', summary: 'no ignore rule', disjuncts: [{ id: 'secrets_kept_out.d1', holds: false, found: 'no ignore rule' }, { id: 'secrets_kept_out.d2', holds: false, found: 'no push protection' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  assert.equal(mdDetail(md, 'pr_templates'), '1. Met · in the repository · pr_templates.d1.');
  assert.match(wayItems(htmlEntry(html, 'pr_templates'))[0], /^Met · in the repository pr_templates\.d1 (?!:)/, 'html: the summary says it, so the way shows no finding');
  // Only the way whose finding is the summary loses it.
  const items = wayItems(htmlEntry(html, 'secrets_kept_out'));
  assert.match(items[0], /secrets_kept_out\.d1 (?!:)/, items[0]);
  assert.match(items[1], /secrets_kept_out\.d2 : no push protection /);
  assert.ok(mdDetail(md, 'secrets_kept_out').includes('Found: no push protection') && !mdDetail(md, 'secrets_kept_out').includes('Found: no ignore rule'), mdDetail(md, 'secrets_kept_out'));
  assert.deepEqual(explain(find(r, 'secrets_kept_out'), crit('secrets_kept_out')).ways.slice(0, 2).map((w) => w.found), [null, 'no push protection']);
});

scenario('A fail has no sentence unless a way could not be checked', () => {
  const ctx = complete();
  const r = ctx.report;
  fail(find(r, 'large_file_detection'), crit('large_file_detection'));
  fail(find(r, 'pr_templates'), crit('pr_templates'));
  set(find(r, 'secrets_kept_out'), { result: 'FAIL', summary: 'no ignore rule', disjuncts: [{ id: 'secrets_kept_out.d1', holds: false, found: 'no ignore file' }, { id: 'secrets_kept_out.d2', holds: false, found: 'not checked', system: 'forge' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  const fix = 'Run the assessment again and declare forge access at the start.';
  const cases = [['large_file_detection', ''], ['pr_templates', ''], ['secrets_kept_out', fix]];
  for (const [criterion, more] of cases) {
    assert.equal(verdictOf(htmlEntry(html, criterion)), more, `${criterion}: its sentences`);
    assert.equal(badgeOf(htmlEntry(html, criterion)), 'Fail');
    assert.ok(mdDetail(md, criterion).startsWith(more ? `${more} 1. Not met` : '1. Not met'), `markdown ${criterion}: ${mdDetail(md, criterion)}`);
  }
  assert.ok(wayItems(htmlEntry(html, 'large_file_detection')).every((t) => statusOf(t) === 'Not met'), 'every way Not met');
  const items = wayItems(htmlEntry(html, 'secrets_kept_out'));
  assert.match(items[0], /^Not met · in the repository secrets_kept_out\.d1 : no ignore file /);
  assert.match(items[1], /^Not checked \(no forge access\) · in the forge settings secrets_kept_out\.d2 (?!:)/, 'the status names the cause, and shows no finding');
  assert.ok(mdDetail(md, 'secrets_kept_out').endsWith('2. Not checked (no forge access) · in the forge settings · secrets_kept_out.d2.'), mdDetail(md, 'secrets_kept_out'));
  assertNothingRestated(md, html, 'fails');
});

scenario('An override shows its text', () => {
  const ctx = complete();
  set(find(ctx.report, 'ownership_documented'), {
    result: 'FAIL',
    summary: 'only a placeholder owner',
    disjuncts: [{ id: 'ownership_documented.d1', holds: true, found: 'CODEOWNERS names @TBD' }, { id: 'ownership_documented.d2', holds: false, found: 'absent' }, { id: 'ownership_documented.d3', holds: false, found: 'absent' }],
    overrides: ['ownership_documented.o1'],
  });
  rescore(ctx);
  const { md, html } = render(ctx);
  const text = crit('ownership_documented').overrides[0].text;
  assert.ok(text.includes('`'), 'fixture: the override text holds inline code');
  assert.ok(mdDetail(md, 'ownership_documented').startsWith(`Override ownership_documented.o1: ${text} 1. Met`), mdDetail(md, 'ownership_documented'));
  const entry = htmlEntry(html, 'ownership_documented');
  assert.equal(badgeOf(entry), 'Fail');
  assert.deepEqual(sentencesOf(entry).map(squash), [squash(shown(text))], 'the one sentence is the override text');
  const code = /`([^`]+)`/.exec(text)[1];
  assert.ok(entry.slice(0, entry.indexOf('<ul>')).includes(`<code>${code}</code>`), "the table's inline code is code");
  assert.deepEqual(wayItems(entry).map(statusOf), ['Met', 'Not met', 'Not met']);

  // Every override in the table: its text exactly as written, whether or not a way is met.
  const overridden = ctx.table.criteria.filter((c) => c.overrides.length);
  assert.ok(overridden.length >= 2, 'fixture: the table has overrides');
  for (const c of overridden) {
    for (const disjuncts of [[{ id: c.disjuncts[0].id, holds: true, found: 'x' }], []]) {
      const e = explain({ criterion: c.id, app: null, result: 'FAIL', summary: 'x', disjuncts, overrides: [c.overrides[0].id], skip: null, checked: [] }, c);
      assert.equal(e.line, c.overrides[0].text, c.id);
      assert.deepEqual(e.detail, [], `${c.id}: no detail`);
    }
  }
  // An override the table has no text for is named by its id.
  const unknown = explain({ criterion: 'ownership_documented', app: null, result: 'FAIL', summary: 'x', disjuncts: [{ id: 'ownership_documented.d2', holds: true, found: 'x' }], overrides: ['ownership_documented.o9'], skip: null, checked: [] }, crit('ownership_documented'));
  assert.equal(unknown.line, 'Override ownership_documented.o9 (the criteria table has no wording for it).');
  // A way that couldn't be checked: the detail says how to check it.
  const nc = explain({ criterion: 'ownership_documented', app: null, result: 'FAIL', summary: 'x', disjuncts: [{ id: 'ownership_documented.d1', holds: false, found: 'not checked', system: 'history' }], overrides: ['ownership_documented.o1'], skip: null, checked: [] }, crit('ownership_documented'));
  assert.deepEqual(nc.detail.map(plainSentence), ['Run the assessment again on a full clone.']);
  assertNothingRestated(md, html, 'override');
});

scenario('Results that are neither pass nor fail', () => {
  const ctx = complete({ table: WIDE, audit: AUDIT });
  const r = ctx.report;
  const at = (id) => crit(id, WIDE);
  skip(find(r, 'agent_sandboxing'), at('agent_sandboxing'));
  assert.equal(find(r, 'agent_sandboxing').skip?.system, 'forge', 'fixture: forge not declared');
  assert.equal(find(r, 'work_item_defined').skip?.system, 'tracker', 'fixture: tracker not declared');
  set(find(r, 'history_check'), { result: 'SKIP', summary: 'shallow clone', disjuncts: [], skip: { kind: 'unreachability', system: 'history' } });
  skip(find(r, 'schema_migrations', 'web'), at('schema_migrations'));
  rescore(ctx);
  const { md, html } = render(ctx);
  // Not checked: the cause, then what to do.
  const cases = [
    ['agent_sandboxing', "Forge access wasn't declared.", 'Run the assessment again and declare forge access at the start.'],
    ['work_item_defined', "Tracker access wasn't declared.", 'Run the assessment again and declare tracker access at the start.'],
    ['history_check', 'The git history was missing or too shallow.', 'Run the assessment again on a full clone.'],
  ];
  for (const [criterion, line, more] of cases) {
    assert.ok(mdDetail(md, criterion).startsWith(`${line} ${more}`), `markdown ${criterion}: ${mdDetail(md, criterion)}`);
    const entry = htmlEntry(html, criterion);
    assert.equal(badgeOf(entry), 'Not checked');
    assert.deepEqual(sentencesOf(entry), [line, more], `html ${criterion}: the cause, then what to do`);
  }
  // The in-repository ways checked first are Not met; the forge way is Not checked. The line names the cause,
  // so a way not checked for that cause doesn't name it again.
  const sandbox = wayItems(htmlEntry(html, 'agent_sandboxing'));
  const ways = at('agent_sandboxing').disjuncts;
  assert.ok(ways.some((d) => d.where === 'in-tree') && ways.at(-1).where === 'hosted', 'fixture: ways in the repository, then one on the forge');
  assert.deepEqual(sandbox.map(statusOf), ways.map((d) => (d.where === 'in-tree' ? 'Not met' : 'Not checked')));
  assert.match(sandbox.at(-1), new RegExp(`^Not checked · in (?:the forge settings|pull requests) ${ways.at(-1).id.replace('.', '\\.')} `));
  assert.match(wayItems(htmlEntry(html, 'history_check'))[0], /^Not checked · in the git history history_check\.d1 /);
  assert.match(mdDetail(md, 'agent_sandboxing'), new RegExp(`${ways.length}\\. Not checked · in (?:the forge settings|pull requests) · ${ways.at(-1).id.replace('.', '\\.')}`));
  for (const [criterion] of cases) {
    assert.equal(/Not checked \(no /.test(textOf(htmlEntry(html, criterion))), false, `html ${criterion}: the cause once`);
    assert.equal(/Not checked \(no /.test(mdDetail(md, criterion)), false, `markdown ${criterion}: the cause once`);
  }
  // Does not apply: the table's condition, and no ways, which have no status.
  const na = `Doesn't apply when ${at('schema_migrations').skip.condition}.`.replace(/\.\.$/, '.');
  assert.equal(mdDetail(md, 'schema_migrations', 'web'), na, 'markdown: the condition, and no items');
  const entry = htmlEntry(html, 'schema_migrations', 'web');
  assert.equal(badgeOf(entry), 'Does not apply');
  assert.deepEqual(sentencesOf(entry).map(squash), [squash(shown(na))]);
  assert.deepEqual(wayItems(entry), [], 'no ways listed for an entry that does not apply');
  // Without the table, a does-not-apply entry has no sentence.
  assert.deepEqual(explain({ criterion: 'schema_migrations', app: 'web', result: 'SKIP', summary: 'x', disjuncts: [], overrides: [], skip: { kind: 'does-not-apply', system: null }, checked: [] }, null).lineParts, []);
  assertNothingRestated(md, html, 'not checked and does not apply');
});

scenario('Result words', () => {
  const ctx = complete({ audit: AUDIT });
  const r = ctx.report;
  skip(find(r, 'monorepo_workspace'), crit('monorepo_workspace'));
  skip(find(r, 'schema_migrations', 'web'), crit('schema_migrations'));
  fail(find(r, 'lint_format', 'svc'), crit('lint_format'));
  set(find(r, 'flaky_test_detection', 'svc'), { result: 'SKIP', summary: 'no retry configuration', disjuncts: [], skip: { kind: 'unreachability', system: 'forge' }, checked: [] });
  rescore(ctx);
  const { md, html } = render(ctx);
  const results = resultsOf(html);
  const word = (id) => textOf(elementWith(elementWith(results, `<summary id="c-${id}"`), 'class="badge ')).trim();
  const kind = (id) => /class="badge ([a-z]+)"/.exec(elementWith(results, `<summary id="c-${id}"`))[1];
  // A criterion's row says its result in the result words, once.
  assert.deepEqual([word('work_item_defined'), kind('work_item_defined')], ['Not checked', 'nc']);
  assert.deepEqual([word('monorepo_workspace'), kind('monorepo_workspace')], ['Does not apply', 'na']);
  assert.deepEqual([word('pr_templates'), kind('pr_templates')], ['Pass', 'pass']);
  assert.deepEqual([word('lint_format'), kind('lint_format')], ['Partial', 'partial']);
  // Each application's entry names it, then says its result once, by the badge: a sentence only says what the badge can't.
  const head = (id, app) => textOf(elementWith(htmlEntry(html, id, app), '<code')).trim();
  assert.equal(head('schema_migrations', 'web'), 'web');
  assert.equal(head('flaky_test_detection', 'svc'), 'svc');
  const na = `Doesn't apply when ${crit('schema_migrations').skip.condition}.`.replace(/\.\.$/, '.');
  assert.deepEqual([badgeOf(htmlEntry(html, 'schema_migrations', 'web')), squash(verdictOf(htmlEntry(html, 'schema_migrations', 'web')))], ['Does not apply', squash(shown(na))]);
  assert.deepEqual([badgeOf(htmlEntry(html, 'flaky_test_detection', 'svc')), sentencesOf(htmlEntry(html, 'flaky_test_detection', 'svc'))[0]], ['Not checked', "Forge access wasn't declared."]);
  assert.deepEqual([badgeOf(htmlEntry(html, 'schema_migrations', 'svc')), verdictOf(htmlEntry(html, 'schema_migrations', 'svc'))], ['Pass', '']);
  for (const [id, app] of [['schema_migrations', 'web'], ['flaky_test_detection', 'svc'], ['schema_migrations', 'svc']]) {
    const entry = htmlEntry(html, id, app);
    assert.equal((entry.match(/class="badge /g) ?? []).length, 1, `${id} ${app}: one result badge`);
    assert.equal(/\b(?:Passed|Failed)\./.test(textOf(entry)), false, `${id} ${app}: the result word is not repeated`);
  }
  // The report's own labels use the result words; the table's wording and the assessor's summaries may use any word.
  const labels = [...results.matchAll(/<span class="badge [a-z]+">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.ok(labels.length > r.verdicts.length, 'fixture: a badge per criterion and per entry');
  assert.deepEqual([...new Set(labels)].sort(), ['Does not apply', 'Fail', 'Not checked', 'Partial', 'Pass']);
  const statuses = [...results.matchAll(/<li><b>([^<]*)<\/b>/g)].map((m) => m[1].split(' · ')[0]);
  assert.deepEqual([...new Set(statuses)].sort(), ['Met', 'Not checked', 'Not met', 'Not needed'], 'and each way a status word');
  // Markdown: the result word, then the detail, then the summary.
  assert.ok(md.includes('| Criterion | Application | Result | Detail | What we found |'));
  const row = (id, app = '') => unmd(md.split('\n').find((l) => l.startsWith(`| ${id} | ${app} | `)));
  assert.ok(row('work_item_defined').startsWith("| work_item_defined |  | Not checked | Tracker access wasn't declared."), row('work_item_defined'));
  assert.ok(row('schema_migrations', 'web').startsWith("| schema_migrations | web | Does not apply | Doesn't apply when "), row('schema_migrations', 'web'));
  assert.ok(row('pr_templates').startsWith('| pr_templates |  | Pass | 1. Met'), row('pr_templates'));
  assert.equal(/\| (PASS|FAIL|SKIP) \|/.test(md), false, 'markdown: no result code in the Result column');
});

scenario('Report on another table version', () => {
  const ctx = complete({ audit: AUDIT });
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  set(find(ctx.report, 'ownership_documented'), { result: 'FAIL', summary: 'placeholder owner', disjuncts: [{ id: 'ownership_documented.d1', holds: true, found: 'x' }], overrides: ['ownership_documented.o1'] });
  rescore(ctx);
  const other = { ...asFinished(ctx.report, ctx.table), tableVersion: '0.9' };
  const md = renderMarkdown(other, { table: ctx.table });
  const html = renderHtml(other, { table: ctx.table });
  const NOTE = `Note: This report used criteria table 0.9, not ${TABLE.tableVersion}, so its criteria and ways are shown by identifier only.`;
  const wording = [crit('pr_templates').disjuncts[0].text, crit('pr_templates').reason, crit('pr_templates').title, crit('ownership_documented').overrides[0].text, crit('work_item_defined').skip.condition];
  for (const [name, out] of [['markdown', unmd(md)], ['html', textOf((html))]]) {
    assert.equal(out.split(NOTE).length - 1, 1, `${name}: the note, once`);
    for (const w of wording) assert.equal(out.includes(shown(w)), false, `${name}: no wording from this table (${w.slice(0, 30)})`);
    for (const id of ['pr_templates', 'pr_templates.d1', 'ownership_documented.o1']) assert.ok(out.includes(id), `${name}: ${id} by its identifier`);
  }
  // No way has a position, so the Markdown numbers none; the HTML lists each recorded way by its id and status alone.
  assert.equal(mdDetail(md, 'pr_templates'), 'Not met · pr_templates.d1. Found: absent.');
  assert.ok(mdDetail(md, 'ownership_documented').startsWith('Override ownership_documented.o1.'), mdDetail(md, 'ownership_documented'));
  assert.equal(/<summary id=/.test(html), false, 'no criterion anchor: nothing links into a table the page does not hold');
  assert.equal(assertLinksResolve((html), 'another table version'), 0, 'and no link at all');
  // The same for an id this table does not have, on its own version: the rest keep their wording.
  const odd = complete({ audit: AUDIT });
  set(find(odd.report, 'pr_templates'), { result: 'FAIL', summary: 'x', disjuncts: [{ id: 'pr_templates.d1', holds: false, found: 'absent' }, { id: 'pr_templates.d9', holds: false, found: 'absent' }] });
  rescore(odd);
  const rendered = render(odd);
  const ODD_NOTE = `Note: Criteria table ${TABLE.tableVersion} doesn't have pr_templates.d9, so it is shown by identifier only.`;
  for (const [name, out] of [['markdown', unmd(rendered.md)], ['html', textOf((rendered.html))]]) assert.equal(out.split(ODD_NOTE).length - 1, 1, `${name}: the note, once`);
  const items = wayItems(htmlEntry(rendered.html, 'pr_templates'));
  assert.match(items[0], /^Not met · in the repository pr_templates\.d1 /);
  assert.equal(items[1], 'Not met pr_templates.d9 : absent', 'the unknown way: its status, id and finding, with no place and no wording');
  assert.ok(assertLinksResolve((rendered.html), 'an id the table does not have') > 0);
});

scenario('Fail with ways in two hosted systems not checked', () => {
  const table = tableWith('evidence', [
    { id: 'evidence.d1', text: 'A tracked template asks for evidence.', where: 'in-tree', system: null },
    { id: 'evidence.d2', text: 'Closed work items record what was verified.', where: 'hosted', system: 'tracker' },
    { id: 'evidence.d3', text: 'Merged pull requests record what was verified.', where: 'hosted', system: 'forge' },
  ]);
  const ctx = complete({ table, audit: AUDIT });
  set(find(ctx.report, 'evidence'), { result: 'FAIL', summary: 'nothing found', disjuncts: [{ id: 'evidence.d1', holds: false, found: 'absent' }, { id: 'evidence.d2', holds: false, found: 'not checked', system: 'tracker' }, { id: 'evidence.d3', holds: false, found: 'not checked', system: 'forge' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  const fix = 'Run the assessment again and declare forge access and tracker access at the start.';
  assert.ok(mdDetail(md, 'evidence').startsWith(`${fix} 1. Not met`), mdDetail(md, 'evidence'));
  const entry = htmlEntry(html, 'evidence');
  assert.deepEqual(sentencesOf(entry), [fix]);
  assert.deepEqual(wayItems(entry).map(statusOf), ['Not met', 'Not checked (no tracker access)', 'Not checked (no forge access)'], 'each status names its own cause');
});

scenario('An application criterion gives each application its own entry and ways', () => {
  const ctx = complete();
  const r = ctx.report;
  set(find(r, 'test_isolation', 'svc'), { result: 'PASS', summary: 'svc isolates', disjuncts: [{ id: 'test_isolation.d1', holds: true, found: 'each test opens a transaction' }] });
  set(find(r, 'test_isolation', 'web'), { result: 'FAIL', summary: 'web shares state', disjuncts: [{ id: 'test_isolation.d1', holds: false, found: 'one shared database' }, { id: 'test_isolation.d2', holds: false, found: 'no per-test setup' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  const fold = foldOf(html, 'test_isolation');
  assert.equal(textOf(elementWith(elementWith(fold, '<summary'), 'class="badge ')).trim(), 'Partial', 'the criterion: some applications pass');
  assert.deepEqual([badgeOf(htmlEntry(html, 'test_isolation', 'svc')), badgeOf(htmlEntry(html, 'test_isolation', 'web'))], ['Pass', 'Fail']);
  assert.deepEqual(wayItems(htmlEntry(html, 'test_isolation', 'svc')).map(statusOf), ['Met', 'Not needed']);
  assert.deepEqual(wayItems(htmlEntry(html, 'test_isolation', 'web')).map(statusOf), ['Not met', 'Not met']);
  assert.ok(textOf(htmlEntry(html, 'test_isolation', 'web')).includes('one shared database') && !textOf(htmlEntry(html, 'test_isolation', 'svc')).includes('one shared database'), 'each entry shows its own findings');
  // Why the criterion matters is said once, above the entries.
  assert.equal(textOf(fold).split(shown(crit('test_isolation').reason)).length - 1, 1);
  assert.ok(mdDetail(md, 'test_isolation', 'svc').startsWith('1. Met') && mdDetail(md, 'test_isolation', 'web').startsWith('1. Not met'));
});

scenario('A does-not-apply condition from thenSkip', () => {
  const ctx = complete({ table: WIDE });
  const c = crit('two_systems', WIDE);
  set(find(ctx.report, 'two_systems'), { result: 'SKIP', summary: 'no agent-dispatched pull request', disjuncts: [], skip: { kind: 'does-not-apply', system: null } });
  rescore(ctx);
  const { md, html } = render(ctx);
  const na = `Doesn't apply when ${c.thenSkip.condition}.`;
  assert.equal(mdDetail(md, 'two_systems'), na, 'the condition of the second skip, not the first');
  assert.deepEqual([badgeOf(htmlEntry(html, 'two_systems')), sentencesOf(htmlEntry(html, 'two_systems'))], ['Does not apply', [na]]);
  assert.equal(explain(find(ctx.report, 'two_systems'), c).line, na);
});

scenario('Table wording cannot inject markup', () => {
  const P = '<img src=x onerror=alert(1)>';
  const E = '&lt;img src=x onerror=alert(1)&gt;';
  const table = miniTable([['c0'], ['c1', 'repo', 'does-not-apply']]);
  const c0 = table.criteria[0];
  Object.assign(c0, { title: P, group: P, reason: P, source: P, disjuncts: [{ ...c0.disjuncts[0], text: P }, { id: 'c0.d2', text: `\`${P}\``, where: 'in-tree', system: null }], overrides: [{ id: 'c0.o1', text: P }] });
  table.criteria[1].skip.condition = P;
  const ctx = complete({ table });
  // Recorded ids the table does not have are report text: a way id and an override id.
  set(find(ctx.report, 'c0'), { result: 'FAIL', summary: 'x', disjuncts: [{ id: 'c0.d1', holds: true, found: 'x' }, { id: 'c0.d2', holds: false, found: 'x' }, { id: P, holds: false, found: 'y' }], overrides: ['c0.o1', P] });
  skip(find(ctx.report, 'c1'), table.criteria[1]);
  rescore(ctx);
  const { md, html } = render(ctx);
  const markup = pageOf(html);
  assert.equal(/<img\b/i.test(markup) || /<img\b/i.test(md), false, 'no img element in either rendering');
  const text = textOf(markup);
  assert.ok(text.split(P).length - 1 >= 9, `each string shown as text (${text.split(P).length - 1} times)`);
  const entry = htmlEntry(html, 'c0');
  assert.ok(entry.includes(`<code>${E}</code>`), 'a recorded way id shown as text, as code');
  assert.ok(wayItems(entry).some((t) => t === `Not met ${P} : y`), 'the recorded way the table lacks: its status, id and finding');
  assert.ok(verdictOf(entry).includes(`Override ${P} (the criteria table has no wording for it).`), 'a recorded override id shown as text');
  assert.ok(foldOf(html, 'c0').startsWith(`<details><summary id="c-c0"><b>${E}</b>`), 'the title is text');
  assert.ok(markup.includes(`<h3>${E}</h3>`), 'the category name is text');
  assert.ok(markup.includes(`<a href="#c-c0">${E}</a>`), 'and the to-do item links by the criterion id, never by table wording');
  assertLinksResolve(markup, 'hostile wording and ids');
});

test('the Markdown verdict and the HTML verdict come from one view model', () => {
  const ctx = complete({ audit: AUDIT });
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  skip(find(ctx.report, 'agent_sandboxing'), crit('agent_sandboxing'));
  skip(find(ctx.report, 'schema_migrations', 'web'), crit('schema_migrations'));
  set(find(ctx.report, 'ownership_documented'), { result: 'FAIL', summary: 'x', disjuncts: [{ id: 'ownership_documented.d1', holds: true, found: 'x' }], overrides: ['ownership_documented.o1'] });
  set(find(ctx.report, 'flaky_test_detection', 'web'), { result: 'PASS', summary: 'retries', disjuncts: [{ id: 'flaky_test_detection.d2', holds: true, found: 'retry configured' }] });
  set(find(ctx.report, 'secrets_kept_out'), { result: 'FAIL', summary: 'x', disjuncts: [{ id: 'secrets_kept_out.d1', holds: false, found: 'absent' }, { id: 'secrets_kept_out.d2', holds: false, found: 'not checked', system: 'forge' }] });
  rescore(ctx);
  const { md, html } = render(ctx);
  let said = 0;
  for (const v of ctx.report.verdicts) {
    // Compared without spaces: the HTML's inline code splits the text. The Markdown puts "Override <id>:" before an override's text.
    const plain = squash(verdictOf(htmlEntry(html, v.criterion, v.app)));
    const mdLine = (v.overrides ?? []).reduce((t, id) => t.replace(`Override${id}:`, ''), squash(mdDetail(md, v.criterion, v.app).replaceAll('`', '')));
    assert.ok(mdLine.startsWith(plain), `${v.criterion} ${v.app ?? ''}: ${plain}`);
    const e = explain(v, crit(v.criterion));
    assert.equal(plain, squash(shown([e.line, ...e.detail.map(plainSentence)].filter(Boolean).join(' '))), `${v.criterion} ${v.app ?? ''}: the HTML shows the view model's line and detail`);
    if (plain) said += 1;
  }
  assert.ok(said >= 5, 'fixture: entries with a sentence');
});

test('numbers are words from one to nine and digits from 10, and ordinals follow', async () => {
  const { num, ordinal, inDigits } = await import('../../skills/agent-readiness/scripts/lib/ways.mjs');
  assert.deepEqual([0, 1, 9, 10, 17].map((n) => num(n)), ['zero', 'one', 'nine', '10', '17']);
  assert.equal(num(8, inDigits(8, 17)), '8', 'a sentence with a number of 10 or more writes every number in digits');
  assert.deepEqual([1, 2, 3, 9, 10, 11, 12, 13, 21, 22, 23, 101, 111].map((n) => ordinal(n)), ['first', 'second', 'third', 'ninth', '10th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  assert.equal(ordinal(2, true), '2nd');
  // The threshold is exactly 10: nine stays in words, 10 is in digits.
  assert.equal(inDigits(9), false);
  assert.equal(inDigits(10), true);
  // A criterion with 12 ways and one met: the statuses carry it, so there is no sentence to number.
  const ways = Array.from({ length: 12 }, (_, i) => ({ id: `big.d${i + 1}`, text: 'x', where: 'in-tree', system: null }));
  const e = explain({ criterion: 'big', app: null, result: 'PASS', summary: 'x', disjuncts: [{ id: 'big.d2', holds: true, found: 'x' }], overrides: [], skip: null, checked: [] }, { id: 'big', scope: 'repo', disjuncts: ways, overrides: [] });
  assert.equal(e.line, '');
  assert.deepEqual(e.detail, []);
  assert.equal(e.ways.length, 12);
  assert.deepEqual(Object.keys(e).sort(), ['detail', 'kind', 'line', 'lineParts', 'overrides', 'result', 'ways'], 'the view model holds nothing for boxes');
});

test('how to check names every system the ways that could not be checked needed', async () => {
  const { howToCheck } = await import('../../skills/agent-readiness/scripts/lib/ways.mjs');
  assert.equal(howToCheck(['forge']), 'Run the assessment again and declare forge access at the start.');
  assert.equal(howToCheck(['tracker']), 'Run the assessment again and declare tracker access at the start.');
  assert.equal(howToCheck([['forge', 'tracker']]), 'Run the assessment again and declare forge access and tracker access at the start.');
  assert.equal(howToCheck(['tracker', 'forge', 'forge']), 'Run the assessment again and declare forge access and tracker access at the start.');
  assert.equal(howToCheck(['history']), 'Run the assessment again on a full clone.');
  assert.equal(howToCheck(['history', 'forge']), 'Run the assessment again on a full clone and declare forge access at the start.');
  assert.equal(howToCheck(['mystery']), 'Run the assessment again with access to the system it reads.');
  assert.equal(howToCheck([null]), 'Run the assessment again with access to the system it reads.');
  // A fail whose ways all need the forge, with and without an override: the same one sentence.
  const nc = (id) => ({ id, holds: false, found: 'not checked', system: 'forge' });
  const four = { id: 'four', scope: 'repo', disjuncts: [1, 2, 3, 4].map((k) => ({ id: `four.d${k}`, text: 'x', where: 'hosted', system: 'forge' })), overrides: [{ id: 'four.o1', text: 'A change can weaken its own verification gate.' }] };
  for (const overrides of [[], ['four.o1']]) {
    const e = explain({ criterion: 'four', app: null, result: 'FAIL', summary: 'x', disjuncts: [1, 2, 3, 4].map((k) => nc(`four.d${k}`)), overrides, skip: null, checked: [] }, four);
    assert.deepEqual(e.detail.map(plainSentence), ['Run the assessment again and declare forge access at the start.'], `overrides ${overrides.length}`);
  }
});

scenario('Not checked for a criterion that needs forge and tracker access', () => {
  const ctx = complete({ table: WIDE, audit: AUDIT });
  const c = crit('two_systems', WIDE);
  const v = find(ctx.report, 'two_systems');
  assert.ok(v, 'fixture: the criterion has an entry');
  assert.deepEqual(c.skip.system, ['forge', 'tracker'], 'fixture: the rule needs both systems');
  // The report records one cause; what to do names every system the rule needs.
  set(v, { result: 'SKIP', summary: 'no forge access', disjuncts: [], skip: { kind: 'unreachability', system: 'forge' } });
  rescore(ctx);
  const { md, html } = render(ctx);
  const line = "Forge access wasn't declared.";
  const more = 'Run the assessment again and declare forge access and tracker access at the start.';
  assert.ok(mdDetail(md, 'two_systems').startsWith(`${line} ${more}`), mdDetail(md, 'two_systems'));
  assert.deepEqual(sentencesOf(htmlEntry(html, 'two_systems')), [line, more]);
  // Without the table (another table version), only the recorded cause is known.
  const bare = explain({ criterion: 'two_systems', app: null, result: 'SKIP', summary: 'x', disjuncts: [], overrides: [], skip: { kind: 'unreachability', system: 'forge' }, checked: [] }, null);
  assert.equal(bare.line, line);
  assert.deepEqual(bare.detail.map(plainSentence), ['Run the assessment again and declare forge access at the start.']);
  // A system the renderer does not know.
  const odd = explain({ criterion: 'zz', app: null, result: 'SKIP', summary: 'x', disjuncts: [], overrides: [], skip: { kind: 'unreachability', system: 'mystery' }, checked: [] }, null);
  assert.equal([odd.line, ...odd.detail.map(plainSentence)].join(' '), "The system it reads wasn't available. Run the assessment again with access to the system it reads.");
});

test('a pass that records no met way has no sentence and does not fail', () => {
  const e = explain({ criterion: 'pr_templates', app: null, result: 'PASS', summary: 'x', disjuncts: [], overrides: [], skip: null, checked: [] }, crit('pr_templates'));
  assert.equal(e.line, '');
  assert.deepEqual(e.lineParts, []);
  assert.deepEqual(e.detail, []);
});
