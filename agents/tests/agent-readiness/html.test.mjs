// The renderings (Markdown and one self-contained HTML document): the Markdown
// leads with the to-do list, the HTML with the level and score and then the
// to-do list; both refuse an invalid report, render one finished on another
// table by identifier only, and redact. The HTML is static, with no script
// element and nothing loaded, carries every value in its markup and no markup
// from report text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BAND_RULE, renderHtml, renderMarkdown, validateReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { contentSecurityPolicy } from '../../skills/agent-readiness/scripts/lib/html.mjs';
import { START_HERE_PROPOSED, stateOf } from '../../skills/agent-readiness/scripts/lib/todo.mjs';
import { RESULT, resultKind } from '../../skills/agent-readiness/scripts/lib/ways.mjs';
import { AUDIT, BASE, FORGE, WIDE, asFinished, complete, crit, decode, elementAt, elementsOf, elementWith, escape, fail, find, finishedReport, miniTable, pageOf, rescore, richReport, scenario, skip, textOf } from './helpers.mjs';
import { TABLE, checkTable } from '../../skills/agent-readiness/scripts/readiness.mjs';

const render = (ctx) => ({ md: renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table }), html: renderHtml(asFinished(ctx.report, ctx.table), { table: ctx.table }) });

/** The tag names and attribute names of the markup, in order: the shape a string must never change. */
const shapeOf = (html) => [...html.replace(/<script\b[\s\S]*?<\/script>/gi, '<script></script>').matchAll(/<\/?([a-z0-9]+)((?:\s+[a-z-:]+(?:="[^"]*")?)*)\s*\/?>/gi)]
  .map((m) => `${m[1]}(${[...m[2].replace(/="[^"]*"/g, '').matchAll(/\s([a-z-:]+)/gi)].map((a) => a[1]).join(',')})`);

/** A section of the page: from its heading to the next section's. */
function sectionOf(html, id) {
  const at = html.indexOf(`<h2 id="${id}">`);
  assert.ok(at >= 0, `a section with id ${id}`);
  const next = html.indexOf('<h2 ', at + 1);
  return html.slice(at, next < 0 ? html.indexOf('</main>') : next);
}
/** A criterion's fold in Results by category: its summary, why it matters and its entries. */
function foldOf(html, id) {
  const at = html.indexOf(`<summary id="c-${id}"`);
  assert.ok(at >= 0, `a fold for ${id}`);
  return elementAt(html, html.lastIndexOf('<details', at));
}
/** The word on a criterion's fold: Pass, Fail, Partial, Not checked or Does not apply. */
const statusWord = (html, id) => textOf(elementWith(elementWith(html, `<summary id="c-${id}"`), 'class="badge ')).trim();
/** A verdict entry in its criterion's fold: the only entry of a repository criterion, or the application's. */
function entryOf(html, v) {
  const fold = foldOf(html, v.criterion);
  const at = fold.indexOf(v.app === null ? '<li>' : `<li><code>${v.app}</code> `);
  assert.ok(at >= 0, `an entry for ${v.criterion} ${v.app ?? ''}`);
  return elementAt(fold, at);
}
/** A criterion's item in the to-do list (Start here or To do). */
function todoItemOf(html, id) {
  const at = html.indexOf(`<a href="#c-${id}">`);
  assert.ok(at > html.indexOf('<h2 id="score">') && at < html.indexOf('<h2 id="results">'), `a to-do item for ${id}`);
  return elementAt(html, html.lastIndexOf('<li>', at));
}

/** A report with a FAIL, a proposal and failing evidence. */
function rich(files = BASE, named = []) {
  const ctx = complete({ files, named });
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  find(ctx.report, 'pr_templates').summary = 'no pull request template is tracked';
  ctx.report.proposals = [{ criterion: 'pr_templates', kind: 'document', summary: 'Add a template', acceptance: 'a template is tracked', effort: 'small', requiresReview: false, riskTrigger: null }];
  rescore(ctx);
  return ctx;
}

const REV = { commit: 'c0ffee5ca1ab1e0000000000000000000000beef', clean: true };
const REVIEW = 'requires separate specification review and human approval';

/**
 * Something in every part a rendering lists: no hosted system declared, so
 * work_item_defined (hosted only) is an unreachability skip with nothing checked
 * and agent_sandboxing one with its in-tree disjuncts checked; a does-not-apply
 * skip and a FAIL on applications; FAILs in several categories; proposals with and
 * without an application; a recorded revision.
 */
function richer() {
  const ctx = complete({ audit: AUDIT });
  ctx.tree.revision = REV;
  const r = ctx.report;
  r.revision = REV;
  fail(find(r, 'pr_templates'), crit('pr_templates'));
  find(r, 'pr_templates').summary = 'no pull request template is tracked';
  fail(find(r, 'lint_format', 'svc'), crit('lint_format'));
  find(r, 'lint_format', 'svc').summary = 'svc has no linter configuration';
  fail(find(r, 'test_performance_tracking', 'web'), crit('test_performance_tracking'));
  skip(find(r, 'agent_sandboxing'), crit('agent_sandboxing'));
  skip(find(r, 'schema_migrations', 'web'), crit('schema_migrations'));
  r.proposals = [
    { criterion: 'pr_templates', kind: 'document', summary: 'Add a template', acceptance: 'a template is tracked', effort: 'small', requiresReview: false, riskTrigger: null },
    { criterion: 'lint_format', moves: ['svc'], kind: 'practice', summary: 'Add a lint config to svc', acceptance: 'svc lints in CI', effort: 'medium', requiresReview: true, riskTrigger: 'verification' },
  ];
  rescore(ctx);
  return ctx;
}

/** Entry counts, counted from the verdicts rather than read from the scores. */
const entryCounts = (ctx) => Object.fromEntries(['PASS', 'FAIL', 'SKIP'].map((res) => [res, ctx.report.verdicts.filter((v) => v.result === res).length]));

scenario('Rendered report', () => {
  const ctx = richer();
  const r = ctx.report;
  const { md, html } = render(ctx);
  const text = textOf(html);
  const g = r.scores.general;
  const n = entryCounts(ctx);
  assert.ok(n.PASS && n.FAIL && n.SKIP, `fixture: every kind of entry (${JSON.stringify(n)})`);
  const unreachable = r.verdicts.filter((v) => v.skip?.kind === 'unreachability');
  assert.deepEqual(unreachable.map((v) => [v.criterion, v.skip.system, v.checked.length > 0]), [['agent_sandboxing', 'forge', true], ['work_item_defined', 'tracker', false]], 'fixture');
  for (const [name, out] of [['markdown', decode(md)], ['html', text]]) {
    for (const v of r.verdicts) assert.ok(out.includes(v.summary), `${name}: summary of ${v.criterion}`);
    for (const [cat, rate] of Object.entries(g.categories)) assert.ok(out.includes(`${cat} ${rate ? rate.display : 'no scored criteria'}`), `${name}: category ${cat} beside its rate`);
    assert.equal(out.split(BAND_RULE).length - 1, 1, `${name}: the band rule once`);
    for (const o of r.observations) for (const e of o.evidence) assert.ok(out.includes(o.id) && out.includes(e), `${name}: observation ${o.id}`);
    assert.equal(/alignment/i.test(out), false, `${name}: no alignment score or section`);
  }
  // Markdown: level and rate, counts, not checked, skips with their system and checked disjuncts, revision, entries, proposals.
  const mdText = decode(md);
  assert.ok(mdText.includes(`- **Readiness:** level ${g.level}, ${g.rate.display} of criteria pass`));
  assert.ok(mdText.includes(`entries: ${n.PASS} pass, ${n.FAIL} fail, ${n.SKIP} skipped`), 'markdown: entry counts');
  assert.ok(mdText.includes('  - not checked: agent_sandboxing (1 entry, forge); work_item_defined (1 entry, tracker)') && !mdText.includes('could not check'), 'markdown: not checked, in the result word');
  const checkedId = find(r, 'agent_sandboxing').checked[0].id;
  const mdRow = (prefix) => mdText.split('\n').find((l) => l.startsWith(prefix)).replace(/\\(.)/g, '$1');
  const sandboxRow = mdRow('| agent_sandboxing |');
  assert.ok(sandboxRow.includes("| Not checked | Forge access wasn't declared. Run the assessment again and declare forge access at the start.") && sandboxRow.includes(`1. Not met · in the repository · ${checkedId}. Found: absent`), `markdown: skip kind, system and checked disjunct in ${sandboxRow}`);
  assert.ok(mdRow('| schema_migrations | web | Does not apply |').includes('| Does not apply | Doesn\'t apply when '), 'markdown: an application skip with its condition');
  assert.ok(mdText.includes(`Revision ${REV.commit} (clean tree)`), 'markdown: revision');
  for (const v of r.verdicts) {
    const row = new RegExp(`^\\| ${escape(v.criterion)} \\| ${escape(v.app ?? '')} \\| ${RESULT[resultKind(v)]} \\|`, 'm');
    assert.match(md, row, `markdown: ${v.criterion} ${v.app ?? ''} ${RESULT[resultKind(v)]}`);
  }
  for (const p of r.proposals) {
    const line = md.slice(md.indexOf('## Proposals')).split('\n').find((l) => l.startsWith(`- ${p.criterion}${p.kind === 'document' ? ' (Document only)' : ''}: `));
    assert.ok(line, `markdown: proposal ${p.criterion}`);
    for (const s of [p.summary, p.acceptance, `Effort: ${p.effort}`, `Review: ${p.requiresReview ? REVIEW : 'normal review'}`, ...(p.moves ?? [])]) assert.ok(decode(line).includes(s), `markdown: proposal ${p.criterion} shows ${s}`);
  }
  // HTML: the same, each beside its label.
  const score = textOf(sectionOf(html, 'score'));
  assert.ok(score.includes(`Level ${g.level} of 5`) && score.includes(`${g.rate.display} of criteria pass`), 'html: level and rate');
  assert.ok(score.includes(`${Object.keys(g.criteria).length} scored criteria · ${n.PASS} entries pass, ${n.FAIL} fail, ${n.SKIP} skipped`), `html: entry counts in ${score}`);
  assert.ok(score.replace(/\s+/g, ' ').includes(`Not checked, and counted as not passing: ${crit('agent_sandboxing').title} agent_sandboxing (needs forge), ${crit('work_item_defined').title} work_item_defined (needs tracker).`), `html: each criterion not checked, with its system, in ${score}`);
  assert.ok(text.includes(`Revision ${REV.commit} (clean tree)`), 'html: revision');
  for (const v of r.verdicts) {
    const entry = textOf(entryOf(html, v));
    assert.ok(entry.includes(RESULT[resultKind(v)]) && (v.app === null || entry.includes(v.app)), `html: ${v.criterion} ${v.app ?? ''} ${RESULT[resultKind(v)]}`);
  }
  const sandbox = textOf(foldOf(html, 'agent_sandboxing'));
  assert.ok(sandbox.includes('Not checked') && sandbox.includes("Forge access wasn't declared.") && new RegExp(`Not met · in the repository ${escape(checkedId)} : absent`).test(sandbox), `html: skip kind, system and checked disjunct in ${sandbox}`);
  // An application's entry: its name, then its result once, by the badge, then the entry's sentence.
  const web = textOf(entryOf(html, find(r, 'schema_migrations', 'web')));
  assert.ok(/^\s*web\s+Does not apply\b/.test(web) && web.includes("Doesn't apply when "), `html: an application skip with its kind and condition: ${web}`);
  // Each proposal sits on its criterion's to-do item.
  for (const p of r.proposals) {
    const item = textOf(todoItemOf(html, p.criterion));
    for (const s of [`Proposed: ${p.summary}`, `Done when: ${p.acceptance}`, `Effort: ${p.effort}`]) assert.ok(item.includes(s), `html: proposal for ${p.criterion} shows ${s} in ${item}`);
    assert.equal(item.includes('(Document only)'), p.kind === 'document', `html: ${p.criterion}'s document-only marker`);
    assert.equal(item.includes('Needs a specification review'), p.requiresReview, `html: ${p.criterion}'s review marker`);
  }
});

test('a criterion not checked says Not checked on its row, and a failing one does not', () => {
  const { html } = render(richer());
  for (const id of ['agent_sandboxing', 'work_item_defined']) assert.equal(statusWord(html, id), 'Not checked', `${id}: its row says Not checked`);
  assert.equal(statusWord(html, 'pr_templates'), 'Fail', 'control: a FAIL does not say Not checked');
});

/** pr_templates FAIL; lint_format partial (svc FAIL, web PASS); test_performance_tracking FAIL on both apps; schema_migrations PASS on svc and does-not-apply on web; monorepo_workspace does-not-apply. */
function mixed() {
  const ctx = complete({ audit: AUDIT });
  const r = ctx.report;
  fail(find(r, 'pr_templates'), crit('pr_templates'));
  fail(find(r, 'lint_format', 'svc'), crit('lint_format'));
  find(r, 'lint_format', 'svc').summary = 'svc has no linter configuration';
  for (const app of ['svc', 'web']) fail(find(r, 'test_performance_tracking', app), crit('test_performance_tracking'));
  skip(find(r, 'schema_migrations', 'web'), crit('schema_migrations'));
  skip(find(r, 'monorepo_workspace'), crit('monorepo_workspace'));
  rescore(ctx);
  return ctx;
}

test('a criterion row states Pass, Fail, Partial, Not checked or Does not apply from its entries', () => {
  const { html } = render(mixed());
  assert.equal(statusWord(html, 'lint_format'), 'Partial', 'one app fails, one passes');
  assert.equal(statusWord(html, 'test_performance_tracking'), 'Fail', 'every app fails');
  assert.equal(statusWord(html, 'schema_migrations'), 'Pass', 'a does-not-apply app does not make it partial');
  assert.equal(statusWord(html, 'pr_templates'), 'Fail');
  assert.equal(statusWord(html, 'work_item_defined'), 'Not checked');
  assert.equal(statusWord(html, 'monorepo_workspace'), 'Does not apply');
});

test('open criteria are folded under Open items in detail, the rest under What passed, each in table order by category', () => {
  const ctx = mixed();
  const { html } = render(ctx);
  const open = new Set(['pr_templates', 'lint_format', 'test_performance_tracking', 'work_item_defined', 'agent_sandboxing'].filter((id) => !['pass', 'na'].includes(stateOf(ctx.report.verdicts.filter((v) => v.criterion === id)))));
  for (const [id, wanted] of [['results', (c) => open.has(c.id)], ['done', (c) => !open.has(c.id)]]) {
    const section = sectionOf(html, id);
    const listed = ctx.table.criteria.filter(wanted);
    const groups = [...new Set(listed.map((c) => c.group))];
    assert.deepEqual(elementsOf(section, '<h3').map((h) => textOf(h).trim()), groups, `${id}: one heading per category, in table order`);
    const parts = section.split(/<h3>[^<]*<\/h3>/).slice(1);
    for (const [i, part] of parts.entries()) {
      const ids = [...part.matchAll(/<summary id="c-([a-z0-9_]+)"/g)].map((m) => m[1]);
      assert.deepEqual(ids, listed.filter((c) => c.group === groups[i]).map((c) => c.id), `${id}: ${groups[i]}`);
    }
  }
  const done = sectionOf(html, 'done');
  assert.ok(done.startsWith('<h2 id="done">What passed</h2>\n<details class="done"><summary>'), 'what passed is one fold, closed');
  assert.equal(/<details[^>]*\sopen/.test(html), false, 'no fold is open to begin with');
});

test('no rendering carries a difficulty: no column, chip, group, filter or row key', () => {
  const ctx = mixed();
  const { md, html } = render(ctx);
  // Structure only: criterion prose may say "basic auth" or "advanced configuration".
  assert.match(md, /^\| Criterion \| Application \| Result \|/m, 'markdown verdict columns');
  assert.doesNotMatch(md, /^\s*- by difficulty:/m, 'markdown score lines');
  assert.doesNotMatch(md, /Difficulty orders the list/, 'markdown band rule');
  assert.doesNotMatch((html), /Difficulty|by difficulty|\b(?:Basic|Intermediate|Advanced)<\//, 'html markup');
  assert.equal('difficulties' in ctx.report.scores.general, false, 'the score has no per-difficulty rates');
});

test("a skip's kind and system are shown in both renderings", () => {
  const ctx = richer();
  const { md, html } = render(ctx);
  assert.ok(decode(md).includes('agent_sandboxing: unreachability, forge; schema_migrations on web: does-not-apply; work_item_defined: unreachability, tracker'), 'markdown: the skipped list');
  const notChecked = elementsOf(elementAt(html, html.indexOf('<p>Not checked, and counted as not passing')), '<code').map((c) => textOf(c).trim());
  assert.deepEqual(notChecked, ['agent_sandboxing', 'work_item_defined'], 'html: the criteria not checked');
  assert.ok(textOf(foldOf(html, 'work_item_defined')).includes("Tracker access wasn't declared."), 'html: the system an unreachability skip needed');
  assert.ok(textOf(entryOf(html, find(ctx.report, 'schema_migrations', 'web'))).includes('Does not apply'), 'html: a does-not-apply skip on its entry');
});

test('a way that needs two hosted systems names both in its expanded row', () => {
  // Only the forge declared: two_systems skips on the tracker.
  const ctx = complete({ table: WIDE, audit: { ...AUDIT, hosted: FORGE } });
  assert.equal(find(ctx.report, 'two_systems').result, 'SKIP', 'fixture');
  const row = textOf(foldOf(render(ctx).html, 'two_systems'));
  assert.ok(row.includes('in pull requests and the tracker'), `the way names both systems: ${row}`);
  assert.ok(row.includes("Tracker access wasn't declared."), 'the verdict names the undeclared one');
});

// ── the to-do list leads both renderings ────────────────────────────────────

test('the Markdown shows Start here and To do before the score; the HTML shows the score, Start here, To do, the open items, then what passed', () => {
  const { md, html } = render(richer());
  const order = (out, marks) => marks.map((m) => out.indexOf(m));
  const inMd = order(md, ['\n## Start here\n', '\n## To do\n', '\n## Scores\n', '\n## Verdicts\n']);
  const inHtml = order(html, ['<h2 id="score">Score</h2>', '<h2 id="start-here">Start here</h2>', '<h2 id="to-do">To do</h2>', '<h2 id="results">', '<h2 id="done">']);
  for (const [name, at] of [['markdown', inMd], ['html', inHtml]]) {
    assert.ok(at.every((i) => i > 0), `${name}: every heading is there (${at})`);
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${name}: in order`);
  }
  assert.ok(md.indexOf(BAND_RULE) > inMd[2], 'markdown: the band rule is under the score, not above the list');
  assert.equal(elementsOf(pageOf(html), '<h2')[0], '<h2 id="score">Score</h2>', 'html: the level and score is the first section');
});

test('both renderings list the start-here criteria in the table\'s order with their state, done or not', () => {
  const ctx = richer();
  const { md, html } = render(ctx);
  const titles = TABLE.startHere.criteria.map((id) => crit(id).title);
  const states = ['Done', 'Done', 'Done', 'Done', 'Done', 'Done', 'Not checked'];
  const items = elementsOf(elementAt(html, html.indexOf('<ol class="todo">')), '<div').map((d) => textOf(d).replace(/\s+/g, ' ').trim());
  assert.deepEqual(items.map((t) => t.replace(/ \d of \d applications pass$/, '')), titles.map((t, i) => `${i + 1}. ${t} ${states[i]}`));
  const lines = decode(md).slice(md.indexOf('## Start here'), md.indexOf('## To do')).split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/\\(.)/g, '$1'));
  assert.deepEqual(lines.map((l) => l.replace(/ \(\d of \d applications pass\)$/, '')), titles.map((t, i) => `${i + 1}. **${t}** (${TABLE.startHere.criteria[i]}): ${states[i]}`));
  // To do: every other criterion not passing, under its category; nothing that passed.
  const todo = sectionOf(html, 'to-do');
  assert.deepEqual([...todo.matchAll(/<a href="#c-([a-z0-9_]+)">/g)].map((m) => m[1]), ['lint_format', 'test_performance_tracking', 'pr_templates', 'work_item_defined']);
  assert.deepEqual(elementsOf(todo, '<h3').map((h) => textOf(h).trim()), ['Code and checks', 'Tests', 'Way of working']);
  const item = textOf(todoItemOf(html, 'lint_format'));
  assert.ok(item.includes('Partly done') && item.includes('1 of 2 applications pass') && item.includes('svc : svc has no linter configuration'), item);
  assert.ok(textOf(todoItemOf(html, 'work_item_defined')).includes('Run the assessment again and declare tracker access at the start.'), 'a criterion not checked says how to have it checked');
});

test('a start-here item that is done links to the What passed heading, an open one to its own evidence', () => {
  const { html } = render(richer());
  const start = elementAt(html, html.indexOf('<ol class="todo">'));
  const links = [...start.matchAll(/<a href="#([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, [...TABLE.startHere.criteria.slice(0, 6).map(() => 'done'), 'c-agent_sandboxing'], 'six done items to #done, the open one to its fold');
  assert.ok(html.indexOf('<h2 id="done">') > 0 && html.includes('<summary id="c-agent_sandboxing"'), 'both targets exist, outside any closed fold for #done');
});

test('the "proposal, not confirmed" sentence shows only while the start-here order is proposed', () => {
  assert.equal(TABLE.startHere.status, 'confirmed', 'fixture: the bundled order is confirmed');
  // A table whose order is still a proposal, as table 1.0's was: its reports render against it.
  const proposedTable = checkTable({ ...TABLE, startHere: { ...TABLE.startHere, status: 'proposed' } });
  const proposed = render(complete({ table: proposedTable }));
  const confirmed = render(complete());
  for (const name of ['md', 'html']) {
    assert.equal(decode(proposed[name]).split(START_HERE_PROPOSED).length - 1, 1, `${name}: said once while proposed`);
    assert.equal(decode(confirmed[name]).includes(START_HERE_PROPOSED), false, `${name}: not said once confirmed`);
    assert.ok(confirmed[name].includes('Start here'), `${name}: control, the confirmed list is still shown`);
  }
});

test('a table with no start-here list gives a rendering with To do alone', () => {
  const { startHere: _gone, ...rest } = TABLE;
  const table = checkTable({ ...rest });
  const ctx = complete({ table });
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  rescore(ctx);
  const { md, html } = render(ctx);
  assert.equal(md.includes('## Start here') || html.includes('id="start-here"'), false);
  assert.ok(md.includes('## To do') && html.includes('<h2 id="to-do">To do</h2>'));
  assert.ok(sectionOf(html, 'to-do').includes('<a href="#c-pr_templates">'), 'every open criterion is under To do');
});

test('a report on another table version gets no to-do list, and its criteria are shown by identifier only', () => {
  const ctx = rich();
  const other = { ...asFinished(ctx.report, ctx.table), tableVersion: '0.9' };
  const md = renderMarkdown(other, { table: ctx.table });
  const html = renderHtml(other, { table: ctx.table });
  for (const [name, out] of [['markdown', md], ['html', (html)]]) {
    assert.equal(/Start here|To do/.test(out), false, `${name}: no to-do list`);
    assert.ok(decode(out).includes(`This report used criteria table 0.9, not ${TABLE.tableVersion}, so its criteria and ways are shown by identifier only.`), `${name}: the note`);
    assert.equal(out.includes(crit('pr_templates').title) || out.includes(crit('pr_templates').reason.slice(0, 40)), false, `${name}: no wording from this table`);
  }
  assert.ok(html.includes('<h2 id="score">Score</h2>'), 'control: the score is still shown');
});

scenario('Unfinished or mismatched report is not rendered', () => {
  const ctx = rich();
  const good = asFinished(ctx.report, ctx.table);
  for (const fn of [renderMarkdown, renderHtml]) assert.ok(fn(good, { table: ctx.table }).length > 0, `control: ${fn.name} renders a finished report`);
  const cases = [
    ['a draft (no reportId)', ctx.report, /no reportId, so it is not a finished report/],
    ['another schema major', { ...good, schemaVersion: '2.0' }, /schemaVersion is not 4\.x, which this helper renders/],
    ['schema 3.2, the previous major', { ...good, schemaVersion: '3.2' }, /schemaVersion is not 4\.x, which this helper renders/],
    ['no scores', { ...good, scores: null }, /no scores/],
    ['not an object', ['x'], /not a JSON object/],
    ['no revision', { ...good, revision: undefined }, /records no revision/],
    ['verdicts not a list', { ...good, verdicts: 'x' }, /verdicts must be a list/],
  ];
  // A score part a renderer reads, missing or malformed: refused, naming the field, never a TypeError.
  const without = (field) => ({ ...good, scores: { general: Object.fromEntries(Object.entries(good.scores.general).filter(([k]) => k !== field)) } });
  const withScore = (patch) => ({ ...good, scores: { general: { ...good.scores.general, ...patch } } });
  assert.ok(good.scores.general, 'fixture: scored');
  for (const field of ['level', 'rate', 'criteria', 'categories', 'skips', 'couldNotCheck', 'tags']) cases.push([`scores.general without ${field}`, without(field), new RegExp(`scores\\.general\\.${field} `)]);
  cases.push(['scores.general.rate without display', withScore({ rate: { num: 1, den: 2 } }), /scores\.general\.rate\.display /]);
  cases.push(['scores.general not an object', { ...good, scores: { general: 'x' } }, /scores\.general must be an object or null/]);
  // An entry inside a score part, not only the part itself.
  for (const field of ['skips', 'couldNotCheck']) cases.push([`scores.general.${field} holding null`, withScore({ [field]: [null] }), new RegExp(`scores\\.general\\.${field}\\[0\\] must be an object`)]);
  const first = Object.keys(good.scores.general.criteria)[0];
  cases.push(['scores.general.criteria value null', withScore({ criteria: { ...good.scores.general.criteria, [first]: null } }), /scores\.general\.criteria entry 1 must be an object/]);
  cases.push(['scores.general.criteria value without counted', withScore({ criteria: { ...good.scores.general.criteria, [first]: { passed: 1 } } }), /scores\.general\.criteria entry 1\.counted must be a number/]);
  cases.push(['an observation without evidence', { ...good, observations: [{ id: 'x' }] }, /observations\[0\]\.evidence must be a list/]);
  // A SKIP verdict whose skip the Markdown reads: missing, or without its kind.
  const skipped = (skipValue) => ({ ...good, verdicts: good.verdicts.map((v, i) => (i === 0 ? { ...v, result: 'SKIP', skip: skipValue } : v)) });
  cases.push(['a SKIP verdict with a null skip', skipped(null), /verdicts\[0\]\.skip must be an object with a string kind for a SKIP verdict/]);
  cases.push(['a SKIP verdict without its skip', skipped(undefined), /verdicts\[0\]\.skip must be an object with a string kind for a SKIP verdict/]);
  cases.push(['a SKIP verdict whose skip has no kind', skipped({ system: null }), /verdicts\[0\]\.skip must be an object with a string kind for a SKIP verdict/]);
  const parts = good.scores.general.parts;
  assert.ok(parts, 'fixture: the score has its two parts');
  cases.push(['a score part without its rate', { ...good, scores: { ...good.scores, general: { ...good.scores.general, parts: { ...parts, repo: { ...parts.repo, rate: undefined } } } } }, /scores\.general\.parts\.repo\.rate /]);
  for (const [name, report, message] of cases) {
    for (const fn of [renderMarkdown, renderHtml]) assert.throws(() => fn(report, { table: ctx.table }), (err) => /^Cannot render this report:/.test(err.message) && message.test(err.message), `${fn.name}: ${name}`);
  }
});

test('a report finished against another copy or version of the table renders by identifier only, never with this table\'s text', () => {
  const ctx = rich();
  const good = asFinished(ctx.report, ctx.table);
  const cases = [
    ['another copy of the same version', { ...good, provenance: { ...good.provenance, table: { sha256: 'f'.repeat(64) } } }, ctx.table, `another copy of criteria table ${ctx.table.tableVersion} than this skill carries`],
    ['no provenance', { ...good, provenance: undefined }, ctx.table, 'than this skill carries'],
    ['another table given', good, miniTable([['pr_templates']]), 'shown by identifier only'],
  ];
  for (const [name, report, table, note] of cases) {
    for (const fn of [renderMarkdown, renderHtml]) {
      const out = decode(fn(report, { table }));
      assert.ok(out.includes(note), `${fn.name}, ${name}: the note`);
      assert.equal(/Start here|To do|Application coverage/.test(out), false, `${fn.name}, ${name}: no to-do list and no application coverage`);
      if (table === ctx.table) assert.equal(out.includes(crit('pr_templates').title), false, `${fn.name}, ${name}: no wording from this table`);
    }
  }
});

test('rendering needs no checkout and does not re-run validation', () => {
  const ctx = rich();
  const report = structuredClone(asFinished(ctx.report, ctx.table));
  const forged = report.scores.general.level === 1 ? 2 : 1;
  report.scores.general.level = forged; // a hand edit validation would reject
  assert.equal(validateReport(report, { table: ctx.table, tree: ctx.tree }).valid, false, 'control: validation would refuse it');
  assert.ok(textOf(renderHtml(report, { table: ctx.table })).includes(`Level ${forged}`), 'the renderer shows what the record says; finishReport is where validation runs');
  assert.ok(renderMarkdown(report, { table: ctx.table }).includes(`level ${forged}`));
});

scenario('Secrets redacted in renderings', () => {
  const ctx = rich();
  const v = find(ctx.report, 'pr_templates');
  v.disjuncts[0].found = 'config has password=hunter2correct in it';
  v.summary = 'leaks password=hunter2correct';
  const { md, html } = render(ctx);
  assert.ok(!md.includes('hunter2correct') && !html.includes('hunter2correct'));
  assert.ok(md.includes('password=') && html.includes('password='), 'control: the surrounding text is rendered');
});

test('secrets are redacted from every report field a rendering shows, not only evidence', () => {
  const ctx = rich();
  const token = `ghp${'_'}${'Ab1'.repeat(12)}`; // built at run time so no scanner reads a literal token
  const r = ctx.report;
  find(r, 'agents_md').skip = { kind: 'password=hunter2correct', system: token }; // a PASS verdict's skip is not checked against the table
  r.run = { password: 'hunter2correct', harness: token };
  r.earlierReports = [{ revision: token, finishedAt: '2026-09-01T00:00:00.000Z', tableVersion: '0.9', level: 2, rate: 'password=hunter2correct', comparable: true, unreadable: false }];
  r.changes = [{ criterion: 'pr_templates', app: null, from: 'password=hunter2correct', to: 'FAIL', since: token }];
  const { md, html } = render(ctx);
  for (const [name, out] of [['markdown', md], ['html', html]]) {
    assert.ok(!out.includes('hunter2correct'), `${name}: no password`);
    assert.ok(!out.includes(token.slice(0, 10)), `${name}: no token, not even truncated`);
  }
});

test('bidirectional-text controls in report text are neutralised in both renderings', () => {
  const ctx = rich();
  find(ctx.report, 'pr_templates').summary = 'abc\u202Edef\u2066ghi';
  const { md, html } = render(ctx);
  for (const out of [md, html]) {
    assert.equal(/[\u202A-\u202E\u2066-\u2069]/.test(out), false);
    assert.ok(out.includes('abc\uFFFDdef\uFFFDghi'), 'control: the text itself is kept');
  }
});

scenario('No outside references', () => {
  const ctx = rich();
  ctx.report.run = { harness: 'https://evil.test/run', model: './model.js' };
  find(ctx.report, 'pr_templates').summary = 'see https://evil.test/a.js and ../secrets/x.css';
  rescore(ctx);
  const { html } = render(ctx);
  // Tags only: text and quoted attribute values cannot hide a `>` from this pattern.
  const tags = [...html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '<script>').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '<style>').matchAll(/<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map((m) => m[0]);
  assert.equal(tags.some((t) => /^<(link|base|iframe|object|embed|img|source|svg|video|audio|form|input|button|select|textarea)\b/i.test(t)), false, 'no loading element and no control');
  const metas = tags.filter((t) => /^<meta\b[^>]*http-equiv/i.test(t));
  assert.equal(metas.length, 1, 'one meta http-equiv');
  assert.equal(metas[0], `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`);
  assert.equal(tags.some((t) => /\s(src|srcset|action|formaction|poster|ping|background|data|xlink:href)=/i.test(t)), false, 'no loading attribute');
  assert.equal(tags.some((t) => /\son[a-z]+=/i.test(t)), false, 'no event handler attribute');
  for (const t of tags) for (const m of t.matchAll(/\shref="([^"]*)"/gi)) assert.ok(m[1].startsWith('#'), `href ${m[1]}`);
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('') + tags.flatMap((t) => [...t.matchAll(/\sstyle="([^"]*)"/gi)].map((m) => m[1])).join('');
  assert.ok(styles.length > 500, 'control: the stylesheet is inline');
  assert.equal(/url\(|@import|@font-face|expression\(/i.test(styles), false, 'no url(, @import or @font-face in any style');
  assert.ok(textOf(html).includes('https://evil.test/a.js'), 'control: the URL is still shown, as text');
});

test('the HTML holds no script element and no external URL, whatever the report says', () => {
  const hostile = rich();
  find(hostile.report, 'pr_templates').summary = 'ends </script><script>alert(1)</script> and see https://evil.test/x.js';
  rescore(hostile);
  for (const ctx of [rich(), richer(), complete(), hostile]) {
    const { html } = render(ctx);
    assert.equal(/<script\b|<\/script>/i.test(html), false, 'no script element at all');
    assert.equal(/javascript:/i.test(html), false, 'no javascript: URL');
    assert.equal(/<noscript\b/i.test(html), false, 'nothing depends on scripting, so nothing is said about it');
    // An external URL can only reach the page as text; none sits in markup, where a browser would follow it.
    const tags = [...html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '<style>').matchAll(/<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map((m) => m[0]);
    assert.equal(tags.some((t) => /(?:https?:|\/\/|file:|data:)/i.test(t.replace(/^<meta http-equiv="Content-Security-Policy"[^>]*>$/, ''))), false, 'no URL in any tag');
    const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('');
    assert.equal(/https?:|url\(|@import/i.test(css), false, 'no URL in the stylesheet');
  }
  assert.ok(textOf(render(hostile).html).includes('</script><script>alert(1)</script>'), 'control: the hostile text is shown as text');
});

test('the Content-Security-Policy meta is the first element in head, and allows no script and no request', () => {
  const { html } = render(rich());
  const head = html.slice(html.indexOf('<head>') + '<head>'.length, html.indexOf('</head>'));
  const first = /^\s*<([a-z]+)\b[^>]*>/.exec(head);
  assert.equal(first[0].trim(), `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy()}">`);
  assert.equal(contentSecurityPolicy(), "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
  assert.equal(/script-src|connect-src|img-src|font-src|https?:|data:/.test(contentSecurityPolicy()), false, 'no source is allowed but inline style');
  assert.ok(html.startsWith('<!doctype html>\n<html lang="en">\n<head>\n<meta http-equiv="Content-Security-Policy"'), 'nothing comes before it');
});

test('every id in the HTML is unique, and every link is a fragment that leads to one of them', (t) => {
  for (const [name, html] of [['a synthetic report', render(richer()).html], ['a finished report with history, changes and a spot-check', renderHtml(richReport(t), { table: TABLE })]]) {
    const markup = (html);
    const ids = [...markup.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(ids.length > TABLE.criteria.length, `${name}: fixture, the page has its ids`);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], `${name}: no id twice`);
    const hrefs = [...markup.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.length >= TABLE.startHere.criteria.length, `${name}: fixture, the to-do list links to the results`);
    for (const h of hrefs) assert.ok(h.startsWith('#') && ids.includes(h.slice(1)), `${name}: ${h} leads to an id in the document`);
  }
});

test('a criterion the table lacks, or whose id is not a plain identifier, is listed by its id with no anchor', () => {
  const ctx = rich();
  const r = asFinished(ctx.report, ctx.table);
  const v = r.verdicts.find((x) => x.app === null && x.result === 'PASS');
  r.verdicts = [...r.verdicts, { ...v, criterion: 'no_such_thing' }, { ...v, criterion: 'x" id="results' }, { ...v, criterion: 'constructor' }];
  const html = renderHtml(r, { table: ctx.table });
  const done = sectionOf(html, 'done');
  const unknown = done.slice(done.indexOf('<h3>Criteria</h3>'));
  assert.ok(done.indexOf('<h3>Criteria</h3>') > 0, 'criteria the table lacks are under their own heading');
  assert.deepEqual(elementsOf(unknown, '<summary').map((s) => [/^<summary>/.test(s), textOf(elementWith(s, '<code>')).trim()]), [[true, 'no_such_thing'], [true, 'x" id="results'], [true, 'constructor']]);
  assert.equal(((html).match(/\sid="results"/g) ?? []).length, 1, 'a hostile id adds no attribute');
  assert.ok(textOf(html).includes(`Note: Criteria table ${TABLE.tableVersion} doesn't have no_such_thing`), 'and the note says the table lacks them');
});

scenario('Sections shown with their data', (t) => {
  const json = finishedReport(t);
  assert.ok(json.earlierReports.length && json.changes.length && json.spotCheck.entries.length, 'fixture: history, changes and spot-check entries');
  const full = renderHtml(json, { table: TABLE });
  const history = textOf(sectionOf(full, 'history'));
  for (const e of json.earlierReports) assert.ok(history.includes(e.reportId), `history lists ${e.reportId}`);
  const changed = elementsOf(sectionOf(full, 'changes'), '<li').map((li) => textOf(li).replace(/\s+/g, ' ').trim());
  assert.equal(changed.length, json.changes.length, 'each change');
  for (const c of json.changes) assert.ok(changed.includes(`${crit(c.criterion).title} ${c.criterion} ${c.app ? `on ${c.app} ` : ''}: ${c.from} → ${c.to} (since ${c.since} )`), `the change of ${c.criterion}, with the revision it is since: ${changed.join(' | ')}`);
  const check = sectionOf(full, 'check-by-hand');
  assert.ok(textOf(check).includes(`Base: report ${json.spotCheck.base.reportId} , revision ${json.spotCheck.base.revision} , finished ${json.spotCheck.base.finishedAt}`), textOf(check));
  assert.equal(elementsOf(check, '<li').length, json.spotCheck.entries.length, 'each spot-check entry listed');
  for (const o of json.observations) assert.ok(textOf(sectionOf(full, 'observations')).includes(o.id));
  // Nothing to show: no section, or the sentence that says why.
  const bare = renderHtml({ ...json, earlierReports: [], changes: [], observations: [], spotCheck: { base: null, noBase: 'no-earlier-report', entries: [], removedApplications: [], addedApplications: [] } }, { table: TABLE });
  for (const id of ['history', 'changes', 'observations']) assert.equal(bare.includes(`<h2 id="${id}">`), false, `no ${id} section`);
  assert.match(textOf(sectionOf(bare, 'check-by-hand')), /No spot-check could be made: no earlier report on this table exists\./);
  const { spotCheck: _none, ...without } = json;
  assert.equal(renderHtml(without, { table: TABLE }).includes('id="check-by-hand"'), false, 'a report that records no spot-check has no such section');
  // Every section is in the page as written: nothing is hidden, and nothing waits for a script.
  assert.equal(/<[a-z0-9]+\b(?:[^>"']|"[^"]*"|'[^']*')*?\s(?:hidden|aria-hidden)(?=[\s/>=])/i.test((full)), false, 'nothing is hidden');
  assert.match(full, /<meta name="color-scheme" content="light dark">/);
  assert.match(full, /@media \(prefers-color-scheme:dark\)/, 'the dark scheme is the system\'s, with no script');
});

scenario('Strings decode to themselves', () => {
  const PAYLOADS = ['<img src=x onerror=alert(1)>', '</script><script>alert(1)</script>', '<a href="javascript:alert(1)">x</a>', `"'><b>`, '<!--'];
  // A harmless string of the same length, so both are cut alike where a rendering shortens a value (a revision).
  const plainOf = (s) => 'qz'.repeat(s.length).slice(0, s.length);
  const dirOf = (s) => `zz${s.includes('/') ? 'evil' : s}`;
  const withText = (s) => {
    // Named so it sorts after svc and web whatever the string: the inventory is in order of name. Named by the
    // developer too, so it is assessed and its id reaches the results and the applications table.
    const dir = dirOf(s);
    const ctx = rich({ ...BASE, [`${dir}/Dockerfile`]: 'FROM x', [`${dir}/package.json`]: '{}' }, [dir]);
    const r = ctx.report;
    assert.ok(r.verdicts.some((v) => v.app === dir), 'fixture: the hostile application is assessed');
    // An earlier report, a bridge, changes and a spot-check, whose strings reach their sections.
    r.earlierReports = [{ reportId: s, revision: s, finishedAt: s, tableVersion: s, tableSha256: s, level: 3, rate: s, comparable: false, trend: 'table-break', unreadable: false }];
    r.bridge = { reportId: s, tableVersions: { from: s, to: s }, axes: [{ axis: 'general', from: s, to: s, change: 1 }] };
    r.changes = [{ criterion: s, app: s, from: s, to: s, since: s }];
    r.spotCheck = { base: { reportId: s, revision: s, finishedAt: s }, noBase: null, entries: [{ criterion: s, app: s, from: s, to: s, summary: s }], removedApplications: [s], addedApplications: [s] };
    r.audit.exclusions = [s];
    for (const v of r.verdicts) {
      v.summary = s;
      for (const d of [...(v.disjuncts ?? []), ...(v.checked ?? [])]) d.found = s;
    }
    for (const o of r.observations) o.evidence = [s];
    for (const p of r.proposals) Object.assign(p, { summary: s, acceptance: s, effort: s, riskTrigger: s });
    r.run = { harness: s, model: s, note: s };
    rescore(ctx);
    return ctx;
  };
  // The page's markup as tags and text: a quoted attribute value may hold `>`, never `"` or `<`.
  const parts = (markup) => markup.split(/(<[a-z/!](?:[^>"']|"[^"]*"|'[^']*')*>)/i);
  for (const s of PAYLOADS) {
    const PLAIN = plainOf(s);
    const plain = withText(PLAIN);
    const hostile = withText(s);
    const a = renderHtml(asFinished(plain.report, plain.table), { table: plain.table });
    const b = renderHtml(asFinished(hostile.report, hostile.table), { table: hostile.table });
    assert.deepEqual(shapeOf(b), shapeOf(a), `tag and attribute sequence unchanged for ${s}`);
    const page = pageOf(b);
    const texts = parts(page).filter((_, i) => i % 2 === 0);
    assert.equal(texts.some((t) => t.includes('<')), false, `no raw < in any text for ${s}`);
    for (const t of parts(page).filter((_, i) => i % 2 === 1)) for (const v of t.matchAll(/="([^"]*)"/g)) assert.equal(v[1].includes('<'), false, `no raw < in an attribute value for ${s}`);
    assert.ok(textOf(page).includes(s), `${s} reads as itself once its references are decoded`);
    // Counted: the string is shown in every place the plain marker is, never dropped from one.
    const shown = (markup, value) => textOf(pageOf(markup)).replaceAll(dirOf(value), '').split(value).length - 1;
    assert.ok(shown(a, PLAIN) > 50, 'fixture: the plain marker is shown in many places');
    assert.equal(shown(b, s), shown(a, PLAIN), `${s} is shown wherever the plain string is`);
  }
});

scenario('Verdict carried by text', () => {
  const ctx = richer();
  assert.ok(['PASS', 'FAIL', 'SKIP'].every((res) => ctx.report.verdicts.some((v) => v.result === res && !v.app)) && ctx.report.verdicts.some((v) => v.result === 'SKIP' && v.app), 'fixture: every result, a skip on the repository and on an application');
  const { html } = render(ctx);
  for (const v of ctx.report.verdicts) {
    const badge = textOf(elementWith(entryOf(html, v), 'class="badge ')).trim();
    assert.equal(badge, RESULT[resultKind(v)], `${v.criterion} ${v.app ?? ''}: its result as visible text`);
  }
  // The to-do list states each state as a word too.
  const words = elementsOf(sectionOf(html, 'start-here') + sectionOf(html, 'to-do'), '<span').filter((s) => s.startsWith('<span class="badge ')).map((s) => textOf(s).trim());
  assert.ok(words.length >= 7 && words.every((w) => ['Done', 'To do', 'Partly done', 'Not checked', 'Does not apply'].includes(w)), words.join(' | '));
});

scenario('Category table matches the scores', () => {
  const ctx = rich();
  const rows = elementsOf(sectionOf(render(ctx).html, 'score'), '<tr').slice(1).map((r) => textOf(r).trim());
  assert.deepEqual(rows, Object.entries(ctx.report.scores.general.categories).map(([cat, rate]) => `${cat} ${rate ? rate.display : 'not scored'}`), 'one row per category, in the score\'s order, each with its rate');
  assert.ok(rows.some((r) => !r.endsWith('100.0%')), 'fixture: not every category passes whole');
});

test('an application id that looks like a secret is redacted in both renderings', () => {
  const dir = `sk${'_'}live${'_'}${'abc123'.repeat(3)}`; // built at run time so no scanner reads a literal key
  const ctx = complete({ files: { ...BASE, [`${dir}/Dockerfile`]: 'FROM x', [`${dir}/package.json`]: '{}' }, named: [dir] });
  assert.ok(ctx.report.verdicts.some((v) => v.app === dir), 'fixture: the application is selected, so it has verdict rows');
  const skippable = ctx.table.criteria.find((c) => c.scope === 'app' && c.skip?.kind === 'does-not-apply');
  skip(find(ctx.report, skippable.id, dir), skippable); // so the skip lists name the application too
  rescore(ctx);
  const { md, html } = render(ctx);
  assert.ok(!md.includes(dir) && !html.includes(dir));
});

test("a PASS or FAIL verdict's skip object is not shown", () => {
  const ctx = complete();
  find(ctx.report, 'agents_md').skip = { kind: 'zzkindmarker', system: 'zzsystemmarker' };
  const markup = (render(ctx).html);
  assert.ok(!markup.includes('zzkindmarker') && !markup.includes('zzsystemmarker'));
});

test('an unknown tree state is not styled as clean', () => {
  const ctx = complete();
  ctx.tree.revision = { commit: 'c0ffee5ca1ab1e0000000000000000000000beef', clean: null };
  ctx.report.revision = { ...ctx.tree.revision };
  const text = textOf(pageOf(render(ctx).html));
  assert.ok(text.includes('tree state unknown'), text.slice(0, 300));
  assert.equal(text.includes('clean tree'), false);
});

test('an earlier report with a secret revision leaks no prefix of it', () => {
  const ctx = complete();
  const token = `ghp${'_'}${'Ab1'.repeat(12)}`; // built at run time so no scanner reads a literal token
  ctx.report.earlierReports = [{ revision: token, finishedAt: '2026-09-01T00:00:00.000Z', tableVersion: '1.0', level: 3, rate: '50.0%', comparable: true, unreadable: false }];
  const { html } = render(ctx);
  assert.ok(sectionOf(html, 'history').includes('50.0%'), 'fixture: the entry is listed');
  assert.ok(!html.includes(token.slice(0, 10)));
});

test('the bidirectional marks are neutralised too', () => {
  const ctx = complete();
  find(ctx.report, 'pr_templates').summary = 'a\u200Fb\u200Ec\u061Cd';
  const { md, html } = render(ctx);
  for (const out of [md, html]) assert.ok(out.includes('a\uFFFDb\uFFFDc\uFFFDd'));
});

// ── Assessing every application ─────────────────────────────────────────────

scenario('Application coverage is shown', () => {
  const ctx = complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' } });
  fail(find(ctx.report, 'lint_format', 'svc'), crit('lint_format'));
  skip(find(ctx.report, 'schema_migrations', 'web'), crit('schema_migrations'));
  rescore(ctx);
  const { md, html } = render(ctx);
  // Partition: some pass (1 / 2), all pass (2 / 2), a does-not-apply skip left out (1 / 1).
  assert.match(md, /- \*\*Assessed applications:\*\* 2 of 3 inventoried, every application with code: svc, web/);
  assert.match(md, /^- lint_format: 1 \/ 2 applications pass$/m);
  assert.match(md, /^- type_check: 2 \/ 2 applications pass$/m);
  assert.match(md, /^- schema_migrations: 1 \/ 1 applications pass \(1 skipped as not applying\)$/m);
  assert.ok(!/^- pr_templates: /m.test(md), 'a repository-scope criterion has no coverage line');
  const apps = sectionOf(html, 'applications');
  assert.match(textOf(apps), /2 of 3 assessed \(every application with code\)\./);
  assert.deepEqual(elementsOf(apps, '<tr').slice(1).map((r) => textOf(r).trim()), ['img other 0 not-selected', 'svc go 1 all-sampleable', 'web node 1 all-sampleable'], 'every inventoried application, assessed or not');
  assert.match(textOf(todoItemOf(html, 'lint_format')), /Partly done\s+1 of 2 applications pass/);
  // A named run says so.
  const named = render(complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' }, named: ['svc'] }));
  assert.match(named.md, /1 of 3 inventoried, named by the developer: svc/);
  assert.match(textOf(sectionOf(named.html, 'applications')), /1 of 3 assessed \(named by the developer\)\./);
});

test('an earlier report on another table, or not comparable, is listed and marked; a report with no finish time reads "not finished", once', () => {
  const ctx = complete();
  ctx.report.earlierReports = [
    { reportId: 'r-a', revision: 'a'.repeat(40), finishedAt: '2026-09-01T00:00:00.000Z', tableVersion: ctx.table.tableVersion, level: 3, rate: '50.0%', comparable: true, trend: 'comparable', unreadable: false },
    { reportId: 'r-b', revision: 'b'.repeat(40), finishedAt: '2026-09-02T00:00:00.000Z', tableVersion: '0.9', level: 2, rate: '30.0%', comparable: false, trend: 'table-break', unreadable: false },
    { reportId: 'r-c', revision: 'c'.repeat(40), finishedAt: '2026-09-03T00:00:00.000Z', tableVersion: ctx.table.tableVersion, level: 2, rate: '31.0%', comparable: false, trend: 'none', unreadable: false },
    { reportId: null, revision: null, finishedAt: null, tableVersion: null, level: null, rate: null, comparable: false, unreadable: true },
  ];
  const { html } = render(ctx);
  const rows = elementsOf(sectionOf(html, 'history'), '<tr').slice(1).map((r) => textOf(r).trim());
  assert.deepEqual(rows, [
    `2026-09-01T00:00:00.000Z r-a ${'a'.repeat(12)} ${ctx.table.tableVersion} level 3, 50.0%`,
    `2026-09-02T00:00:00.000Z r-b ${'b'.repeat(12)} 0.9 level 2, 30.0% (another criteria table)`,
    `2026-09-03T00:00:00.000Z r-c ${'c'.repeat(12)} ${ctx.table.tableVersion} level 2, 31.0% (not comparable)`,
    'unknown time unknown unknown ? unreadable',
  ]);
  assert.equal(ctx.report.finishedAt, null, 'fixture: not finished');
  const header = textOf(html.slice(html.indexOf('<h1>'), html.indexOf('<h2')));
  assert.ok(header.includes(') · not finished · report ') && !/finished not finished|null/.test(header), header);
  const mdHead = render(ctx).md.split('\n')[2];
  assert.ok(mdHead.includes('). Not finished. Table ') && !/Finished/.test(mdHead), mdHead);
});

test('the Markdown never calls an unknown tree state clean', () => {
  const ctx = complete();
  ctx.tree.revision = { commit: 'c0ffee5ca1ab1e0000000000000000000000beef', clean: null };
  ctx.report.revision = { ...ctx.tree.revision };
  const { md } = render(ctx);
  assert.ok(md.includes('(tree state unknown)'), md.split('\n')[2]);
  assert.ok(!md.includes('clean tree'));
});

test('the Markdown shows the tag tallies and the two parts as scored', () => {
  const ctx = mixed();
  const g = ctx.report.scores.general;
  assert.ok(new Set([g.tags.tree, g.tags.history, g.tags.forge]).size === 3, `fixture: distinct tag counts ${JSON.stringify(g.tags)}`);
  assert.notDeepEqual(g.parts.repo, g.parts.app, 'fixture: the parts differ');
  const mdText = decode(render(ctx).md);
  assert.ok(mdText.includes(`counted entries by tag: tree ${g.tags.tree}, history ${g.tags.history}, forge ${g.tags.forge}`));
  const mdPart = (p) => `${p.rate.display} over ${p.criteria} criteria (entries: ${p.pass} pass, ${p.fail} fail)`;
  assert.ok(mdText.includes(`repository scope: ${mdPart(g.parts.repo)}; application scope: ${mdPart(g.parts.app)}`));
});

test('a hand-edited report with odd values still renders: a number for the commit, impossible timestamps', () => {
  const ctx = complete();
  const r = asFinished(ctx.report, ctx.table);
  r.revision = { commit: 7, clean: true };
  r.finishedAt = '2026-13-45T25:00:00.000Z';
  r.earlierReports = [{ revision: 'a'.repeat(40), finishedAt: '2026-10-01T25:00:00.000Z', tableVersion: ctx.table.tableVersion, level: 3, rate: '50.0%', comparable: true, unreadable: false }];
  const text = textOf(pageOf(renderHtml(r, { table: ctx.table })));
  assert.ok(text.includes('Revision 7 '), 'the commit as written');
  assert.ok(text.includes('2026-10-01T25:00:00.000Z'), 'an impossible time as written');
});

test('bidirectional controls in the revision reach no part of the document raw, the title included', () => {
  const ctx = complete();
  const r = asFinished(ctx.report, ctx.table);
  r.revision = { commit: 'ab\u202Ecdef0123456789', clean: true };
  const html = renderHtml(r, { table: ctx.table });
  assert.equal(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(html), false);
  assert.ok(/<title>[^<]*ab�cdef/.test(html), 'control: the title shows the commit, neutralised');
});

test('the Markdown to-do lines escape a finding, a pass note and a proposal like the rest of the file', () => {
  const ctx = richer();
  const hostile = 'x | y <script>alert(1)</script> [link](https://example.com) # h';
  const start = ctx.table.startHere.criteria;
  fail(find(ctx.report, 'ci_checks_on_change'), crit('ci_checks_on_change'));
  const failing = find(ctx.report, 'ci_checks_on_change');
  const passing = ctx.report.verdicts.find((v) => v.result === 'PASS' && start.includes(v.criterion));
  assert.ok(failing && passing, 'control: the fixture has a failing and a passing start-here entry');
  failing.summary = hostile;
  passing.summary = hostile;
  ctx.report.proposals = [{ criterion: failing.criterion, ...(failing.app ? { moves: [failing.app] } : {}), kind: 'practice', summary: hostile, acceptance: hostile, riskTrigger: 'none', requiresReview: false, effort: 'small' }];
  const { md } = render(ctx);
  const todo = md.slice(md.indexOf('## Start here'), md.indexOf('## Scores'));
  const lines = todo.split('\n').filter((l) => l.includes('alert'));
  assert.ok(lines.length >= 3, 'the finding, the pass note and the proposal are all shown');
  for (const line of lines) {
    assert.ok(!line.includes('<script>'), 'no raw markup');
    assert.ok(!/(^|[^\\])\|/.test(line), 'no unescaped pipe');
    assert.ok(!/(^|[^\\])\[link\]\(/.test(line), 'no live link');
  }
});
