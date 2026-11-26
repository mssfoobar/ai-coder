// HTML rendering of a finished report: one plain, self-contained document. It
// holds no script element at all and loads nothing, so it opens from disk and
// prints. It leads with the level and score, then the to-do list
// (lib/todo.mjs): the start-here criteria, then every other open criterion;
// then the evidence for each open criterion, then what passed, folded away.
// Like render.mjs, it needs no checkout and does not re-run validation
// (lib/renderable.mjs). A report finished against another criteria table
// renders by identifier only (tableView in ways.mjs).
//
// Escaping model: the report is redacted whole (redactAll) before anything
// reads it, and every value printed goes through `esc`, table wording too. The
// document's first head element is a Content-Security-Policy that refuses
// every request and every script. readiness.json, written beside it, is the
// data; this page is only for reading.
import { BIDI_CONTROLS, redactAll } from './redact.mjs';
import { assertRenderable } from './renderable.mjs';
import {
  BAND_RULE, DOCUMENT_LABEL, NO_OUTCOMES, OUTCOMES_HEADING, OUTCOMES_INTRO, reachText, readOutcomes, readSpotCheck, noBaseText, SPOT_INTRO,
  repositoryText, runText, selectionText, SIGNAL_LABEL, SIGNALS, signalText, windowText,
} from './report-text.mjs';
import { isOpen, START_HERE_INTRO, START_HERE_PROPOSED, STATE_WORD, stateOf, TODO_INTRO, todoList, todoSummary } from './todo.mjs';
import { trendOf } from './trend.mjs';
import { criterionTitle, explain, locations, missingPartParts, plainSentence, RESULT, resultKind, statusLabel, tableView, whereText } from './ways.mjs';
import { partsOf } from './table.mjs';

/** The policy the document's first head element carries: no request of any kind and no script. */
export function contentSecurityPolicy() {
  return "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
}

const esc = (value) => String(value ?? '').replace(BIDI_CONTROLS, '�').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** Text with `code` spans: the backticks of table wording and summaries become code elements. */
const rich = (value) => String(value ?? '').split('`').map((s, i) => (i % 2 ? `<code>${esc(s)}</code>` : esc(s))).join('');
const tag = (name, body, cls) => `<${name}${cls ? ` class="${cls}"` : ''}>${body}</${name}>`;
const badge = (kind, word) => `<span class="badge ${kind}">${esc(word)}</span>`;
const SAFE_ID = /^[a-z0-9_]+$/;
const anchor = (id) => (SAFE_ID.test(String(id)) ? `c-${id}` : null);
/** A criterion in plain words first, its id after: the table's title, or the id alone when the table lacks it. */
const named = (id, view) => {
  const c = view.criterion(id);
  return c ? `${esc(c.title ?? criterionTitle(id))} <code class="muted">${esc(id)}</code>` : `<code>${esc(id)}</code>`;
};
const CRITERION_WORD = { pass: 'Pass', gaps: 'Pass, parts missing', fail: 'Fail', partial: 'Partial', nc: 'Not checked', na: 'Does not apply', none: 'Not assessed' };

const CSS = [
  ':root{--bg:#fff;--surface:#f6f7f9;--fg:#16181d;--muted:#5b6370;--border:#d9dde3;--pass:#0a7a45;--fail:#b3261e;--warn:#8a5a00;--link:#0b5cad;color-scheme:light dark}',
  '@media (prefers-color-scheme:dark){:root{--bg:#0e1013;--surface:#181b20;--fg:#f1f3f5;--muted:#a3abb6;--border:#2c313a;--pass:#5fd39a;--fail:#ff8a80;--warn:#f2c14e;--link:#7ab8f5}}',
  'body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}',
  'main{max-width:960px;margin:0 auto;padding:24px 16px 64px;overflow-wrap:anywhere}',
  'h1{font-size:24px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 8px;padding-top:12px;border-top:1px solid var(--border)}h3{font-size:16px;margin:20px 0 6px}',
  'p{margin:6px 0}.muted{color:var(--muted)}.small{font-size:13px}',
  'code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}',
  'a{color:var(--link)}a:focus-visible,summary:focus-visible{outline:2px solid var(--link);outline-offset:2px}',
  'ol.todo,ul.todo{list-style:none;padding:0;margin:8px 0}',
  '.todo>li{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:10px 14px;margin:8px 0}',
  '.todo .head{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;font-weight:600}',
  '.todo .n{color:var(--muted);font-variant-numeric:tabular-nums}',
  '.badge{font-size:12px;font-weight:600;border:1px solid currentColor;border-radius:999px;padding:0 8px;white-space:nowrap}',
  '.badge.pass{color:var(--pass)}.badge.fail,.badge.partial{color:var(--fail)}.badge.nc,.badge.none,.badge.gaps{color:var(--warn)}.badge.na{color:var(--muted)}',
  'ul{padding-left:20px;margin:6px 0}li{margin:3px 0}',
  '.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-top:1px solid var(--border);vertical-align:top}th{color:var(--muted);font-weight:600}',
  '.num{text-align:right;font-variant-numeric:tabular-nums}',
  'details{border:1px solid var(--border);border-radius:8px;margin:6px 0;padding:6px 12px}details>summary{cursor:pointer}details>summary>*{margin-right:8px}details[open]>summary{margin-bottom:6px}',
  '.score>span{margin-right:24px;display:inline-block}.score b{font-size:22px}',
  'details.done>summary{font-weight:600}',
  // Printed, every fold is open (where the browser lets CSS open one), links read as text and items keep together.
  '@media print{body{font-size:11pt;background:#fff;color:#000}main{max-width:none;padding:0}a{color:inherit;text-decoration:none}details::details-content{content-visibility:visible;display:block}details>summary{list-style:none}.todo>li{break-inside:avoid}h2{break-after:avoid}}',
].join('');

function documentTitle(report) {
  const g = report.scores.general;
  const score = g ? `Level ${g.level} · ${g.rate.display}` : 'no scored criteria';
  return esc(`Agentic readiness · ${score} · ${String(report.revision.commit ?? 'no commit').slice(0, 12)}`);
}

// ── the to-do list ──────────────────────────────────────────────────────────
function proposalHtml(p) {
  const reach = reachText(p);
  const parts = [
    `<b>Proposed:</b> ${rich(p.summary)}`,
    p.kind === 'document' ? ` <span class="muted">(${esc(DOCUMENT_LABEL)})</span>` : '',
    `<br><span class="muted small">Done when: ${rich(p.acceptance)} · Effort: ${esc(p.effort)}${reach ? ` · Moves ${esc(reach)}` : ''}${p.requiresReview ? ' · Needs a specification review and a person’s approval' : ''}</span>`,
  ];
  return tag('p', parts.join(''));
}

function todoItem(item, n) {
  // An open item links to its evidence; a done one to the What passed heading, since its own fold sits inside a closed one.
  const link = item.state === 'none' ? null : item.state === 'pass' || item.state === 'na' ? 'done' : anchor(item.criterion);
  const title = link ? `<a href="#${link}">${esc(item.title)}</a>` : esc(item.title);
  const count = item.scope === 'app' && item.counted > 0 ? ` <span class="muted small">${esc(item.passing)} of ${esc(item.counted)} ${item.counted === 1 ? 'application passes' : 'applications pass'}</span>` : '';
  const head = `<div class="head">${n ? `<span class="n">${n}.</span>` : ''}${title}${badge(item.state, STATE_WORD[item.state])}${count}</div>`;
  const notes = item.notes.map((f) => tag('li', `${f.app ? `<code>${esc(f.app)}</code>: ` : ''}${rich(f.summary)}`)).join('');
  if (item.state === 'pass' || item.state === 'na') return tag('li', `${head}${n && notes ? tag('ul', notes, 'muted small') : ''}`);
  const findings = item.findings.filter((f) => f.summary).map((f) => tag('li', `${f.app ? `<code>${esc(f.app)}</code>: ` : ''}${rich(f.summary)}`))
    .concat(item.gaps.flatMap((g) => g.missing.map((p) => tag('li', `${g.app ? `<code>${esc(g.app)}</code>: ` : ''}${rich(plainSentence(missingPartParts(p)))}`))));
  return tag('li', [
    head,
    tag('p', rich(item.reason), 'muted small'),
    findings.length ? tag('ul', findings.join('')) : '',
    item.howToCheck ? tag('p', esc(item.howToCheck)) : '',
    ...item.proposals.map(proposalHtml),
  ].join(''));
}

function todoHtml(todo) {
  if (!todo) return '';
  const s = todo.startHere;
  const out = [tag('p', esc(todoSummary(todo)))];
  if (s.items.length) {
    out.push('<h2 id="start-here">Start here</h2>', tag('p', esc(START_HERE_INTRO)));
    if (s.status === 'proposed') out.push(tag('p', esc(START_HERE_PROPOSED), 'muted small'));
    out.push(tag('ol', s.items.map((item, i) => todoItem(item, i + 1)).join(''), 'todo'));
  }
  out.push('<h2 id="to-do">To do</h2>');
  if (!todo.groups.length) out.push(tag('p', 'Nothing else is open.'));
  else out.push(tag('p', esc(TODO_INTRO)), ...todo.groups.flatMap((g) => [tag('h3', esc(g.group)), tag('ul', g.items.map((item) => todoItem(item, 0)).join(''), 'todo')]));
  return out.join('\n');
}

// ── the score ───────────────────────────────────────────────────────────────
function scoreHtml(report, view) {
  const g = report.scores.general;
  if (!g) return '<h2 id="score">Score</h2>\n<p>No criterion was scored.</p>';
  const cats = Object.entries(g.categories).map(([name, rate]) => `<tr><td>${esc(name)}</td><td class="num">${esc(rate ? rate.display : 'not scored')}</td></tr>`).join('');
  const notChecked = g.couldNotCheck.length
    ? tag('p', `Not checked, and counted as not passing: ${g.couldNotCheck.map((c) => `${named(c.criterion, view)} (needs ${esc(c.system)})`).join(', ')}. Declare the system at the start of a run to have it checked.`)
    : '';
  return [
    '<h2 id="score">Score</h2>',
    `<p class="score"><span>Level <b>${esc(g.level)}</b> of 5</span><span><b>${esc(g.rate.display)}</b> of criteria pass</span><span class="muted">${esc(Object.keys(g.criteria).length)} scored criteria · ${esc(g.pass)} entries pass, ${esc(g.fail)} fail, ${esc(g.skips.length)} skipped</span></p>`,
    tag('p', esc(BAND_RULE), 'muted small'),
    `<details><summary>Pass rate by category</summary><div class="scroll"><table><thead><tr><th scope="col">Category</th><th scope="col" class="num">Criteria passing</th></tr></thead><tbody>${cats}</tbody></table></div></details>`,
    notChecked,
  ].join('\n');
}

// ── every result ────────────────────────────────────────────────────────────
function wayItem(w) {
  const label = w.pos ? `${statusLabel(w)} · ${whereText(locations(w.way))}` : statusLabel(w);
  const text = w.way ? `<br><span class="muted small">${rich(w.way.text)}</span>` : '';
  return tag('li', `<b>${esc(label)}</b> <code>${esc(w.id)}</code>${w.found ? `: ${rich(w.found)}` : ''}${text}`);
}

function entryHtml(v, c) {
  const e = explain(v, c);
  const kind = resultKind(v);
  const lines = [e.line, ...e.detail.map(plainSentence)].filter(Boolean).map((l) => tag('p', rich(l)));
  const head = `${v.app ? `<code>${esc(v.app)}</code> ` : ''}${badge(kind ?? 'na', RESULT[kind] ?? String(v.result))} ${rich(v.summary)}`;
  return tag('li', [head, ...lines, e.kind === 'na' || !e.ways.length ? '' : tag('ul', e.ways.map(wayItem).join(''))].join(''));
}

function criterionHtml(id, entries, view) {
  const c = view.criterion(id);
  const state = stateOf(entries);
  const link = anchor(id);
  const summary = `<summary${link && c ? ` id="${link}"` : ''}>${c ? `<b>${esc(c.title ?? criterionTitle(id))}</b>` : `<code>${esc(id)}</code>`}${badge(state, CRITERION_WORD[state])}${c ? `<code class="muted">${esc(id)}</code>` : ''}</summary>`;
  const why = c ? tag('p', `${rich(c.reason)} <span class="small">Source: ${rich(c.source)}</span>`, 'muted') : '';
  // One paragraph per part, numbered as the missing parts are named ("Part 2 missing: …").
  const parts = partsOf(c).map((p, i) => tag('p', `Part ${i + 1}: ${rich(p.text)}`, 'muted small')).join('');
  return `<details>${summary}${why}${parts}${tag('ul', entries.map((v) => entryHtml(v, c)).join(''))}</details>`;
}

/** The report's criteria by category, in the order they first appear, each with its entries and state. */
function criteriaOf(report, view) {
  const ids = [...new Set(report.verdicts.map((v) => v.criterion))];
  return ids.map((id) => {
    const entries = report.verdicts.filter((v) => v.criterion === id);
    return { id, entries, open: isOpen(stateOf(entries)), group: view.criterion(id)?.group ?? 'Criteria' };
  });
}

function byGroup(list, view) {
  return [...new Set(list.map((x) => x.group))].flatMap((group) => [
    tag('h3', esc(group)),
    ...list.filter((x) => x.group === group).map((x) => criterionHtml(x.id, x.entries, view)),
  ]);
}

/** The evidence for every open criterion, folded: what the to-do list links to. */
function openHtml(criteria, view) {
  const open = criteria.filter((x) => x.open);
  const out = ['<h2 id="results">Open items in detail</h2>'];
  if (view.note) out.push(tag('p', esc(view.note)));
  if (!open.length) out.push(tag('p', 'Every criterion assessed passed or does not apply.'));
  else out.push(tag('p', 'What was found for each item not done yet. Open one to see its evidence.', 'muted small'), ...byGroup(open, view));
  return out.join('\n');
}

/** What passed or does not apply, folded away as one section. */
function doneHtml(criteria, view) {
  const done = criteria.filter((x) => !x.open);
  const word = done.length === 1 ? 'criterion' : 'criteria';
  const body = done.length ? byGroup(done, view).join('\n') : tag('p', 'Nothing passed yet.');
  return ['<h2 id="done">What passed</h2>', `<details class="done"><summary>${esc(done.length)} ${word} passed or do not apply. Open to see them.</summary>\n${body}\n</details>`].join('\n');
}

// ── the rest ────────────────────────────────────────────────────────────────
function applicationsHtml(report) {
  const rows = report.inventory.map((a) => `<tr><td><code>${esc(a.id)}</code></td><td>${esc(a.stack)}</td><td class="num">${esc(a.size)}</td><td>${esc(a.selection)}</td></tr>`).join('');
  const selected = report.inventory.filter((a) => a.selection !== 'not-selected').length;
  return [
    '<h2 id="applications">Applications</h2>',
    tag('p', `${esc(selected)} of ${esc(report.inventory.length)} assessed (${esc(selectionText(report))}).`),
    `<div class="scroll"><table><thead><tr><th scope="col">Application</th><th scope="col">Stack</th><th scope="col" class="num">Code files</th><th scope="col">Selection</th></tr></thead><tbody>${rows}</tbody></table></div>`,
  ].join('\n');
}

function outcomesHtml(report) {
  const o = readOutcomes(report);
  const head = `<h2 id="outcomes">${esc(OUTCOMES_HEADING)}</h2>`;
  if (!o) return `${head}\n${tag('p', esc(NO_OUTCOMES))}`;
  const window = windowText(o.window, esc);
  return [head, tag('p', esc(OUTCOMES_INTRO)), tag('ul', SIGNALS.map((k) => tag('li', `<b>${esc(SIGNAL_LABEL[k])}:</b> ${signalText(k, o.signals[k], esc)}`)).join('')), window ? tag('p', window, 'muted small') : ''].join('\n');
}

function historyHtml(report, view) {
  const earlier = report.earlierReports ?? [];
  const changes = report.changes ?? [];
  const out = [];
  if (earlier.length) {
    const rows = earlier.map((e) => {
      const trend = trendOf(e);
      const figures = e.unreadable ? 'unreadable' : `level ${esc(e.level)}, ${esc(e.rate)}${trend === 'table-break' ? ' (another criteria table)' : trend === 'none' ? ' (not comparable)' : ''}`;
      return `<tr><td>${esc(e.finishedAt ?? 'unknown time')}</td><td><code>${esc(e.reportId ?? 'unknown')}</code></td><td><code>${esc(String(e.revision ?? 'unknown').slice(0, 12))}</code></td><td>${esc(e.tableVersion ?? '?')}</td><td>${figures}</td></tr>`;
    }).join('');
    out.push('<h2 id="history">Earlier reports</h2>', `<div class="scroll"><table><thead><tr><th scope="col">Finished (UTC)</th><th scope="col">Report</th><th scope="col">Revision</th><th scope="col">Table</th><th scope="col">Result</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }
  if (changes.length) {
    out.push('<h2 id="changes">Changes since the last comparable report</h2>', tag('ul', changes.map((c) => tag('li', `${named(c.criterion, view)}${c.app ? ` on <code>${esc(c.app)}</code>` : ''}: ${esc(c.from)} → ${esc(c.to)} (since <code>${esc(c.since ?? 'unknown')}</code>)`)).join('')));
  }
  return out.join('\n');
}

function spotCheckHtml(report, view) {
  const s = readSpotCheck(report);
  if (!s) return '';
  const head = '<h2 id="check-by-hand">Check these by hand</h2>';
  if (!s.base) return `${head}\n${tag('p', esc(noBaseText(s.noBase)))}`;
  const apps = (list) => (list.length ? list.map((a) => `<code>${esc(a)}</code>`).join(', ') : 'none');
  const entries = s.entries.map((e) => tag('li', `${named(e.criterion, view)} (${e.app === null || e.app === undefined ? 'repository' : `<code>${esc(e.app)}</code>`}): ${esc(e.from)} → ${esc(e.to)}${typeof e.summary === 'string' ? `. ${rich(e.summary)}` : ''}`));
  return [
    head,
    tag('p', `${esc(SPOT_INTRO)} Base: report <code>${esc(s.base.reportId ?? 'unknown')}</code>, revision <code>${esc(s.base.revision ?? 'unknown')}</code>, finished ${esc(s.base.finishedAt ?? 'unknown')}.`),
    entries.length ? tag('ul', entries.join('')) : tag('p', 'No entry changed since the base in a way that can raise a score.'),
    tag('p', `Removed since the base: ${apps(s.removedApplications)}. Added since the base: ${apps(s.addedApplications)}.`, 'small'),
  ].join('\n');
}

function observationsHtml(report) {
  if (!report.observations?.length) return '';
  return ['<h2 id="observations">Observations (not scored)</h2>', tag('ul', report.observations.map((o) => tag('li', `<b>${esc(o.id)}:</b> ${o.evidence.map(rich).join('; ')}`)).join(''))].join('\n');
}

function scopeHtml(report) {
  const a = report.audit;
  const p = report.provenance ?? {};
  const list = (xs) => (xs.length ? xs.map((x) => `<code>${esc(x)}</code>`).join(', ') : 'none');
  const history = report.history ? (report.history.full ? 'full clone' : `not full (${esc(report.history.reason)})`) : 'not recorded';
  return [
    '<h2 id="scope">What was assessed</h2>',
    tag('ul', [
      `Repository: ${esc(repositoryText(report.repository))}`,
      `Roots: ${list(a.roots)}. Exclusions: ${list(a.exclusions)}. Directories added as applications: ${list(a.developerAdded ?? [])}`,
      `Hosted systems declared: ${a.hosted.length ? a.hosted.map((h) => esc(`${h.kind} ${h.instance}`)).join(', ') : 'none'}`,
      `Verification scope: ${a.verification ? `<code>${esc(JSON.stringify(a.verification))}</code>` : 'none (tracked files and git metadata only)'}`,
      `Git history: ${history}`,
      `Made by ${esc(p.skill?.name)} ${esc(p.skill?.version)} (${esc(p.generator)}), schema ${esc(report.schemaVersion)}, criteria table ${esc(report.tableVersion)} (sha256 <code>${esc(p.table?.sha256)}</code>). Run: ${esc(runText(p.run))}`,
    ].map((l) => tag('li', l)).join('')),
  ].join('\n');
}

function headerHtml(report) {
  const rev = report.revision ?? {};
  const clean = rev.clean === true ? 'clean tree' : rev.clean === false ? 'tree differed from the commit' : 'tree state unknown';
  return [
    '<h1>Agentic readiness</h1>',
    tag('p', esc(repositoryText(report.repository)), 'muted'),
    tag('p', `Revision <code>${esc(rev.commit ?? 'unknown')}</code> (${clean}) · ${report.finishedAt ? `finished ${esc(report.finishedAt)}` : 'not finished'} · report <code>${esc(report.reportId)}</code>`, 'muted small'),
  ].join('\n');
}

/**
 * Render a finished report to one self-contained HTML document. Needs only the
 * report and the table it was finished against (lib/renderable.mjs); throws for
 * anything else.
 */
export function renderHtml(finished, { table }) {
  assertRenderable(finished, table);
  // Rendering does not re-run validation, so no field is trusted to hold what
  // validation would have pinned (a readiness.json can be hand-edited): the
  // report is redacted whole, identifiers included, before anything reads it.
  const report = redactAll(finished);
  const view = tableView(report, table);
  const criteria = criteriaOf(report, view);
  const body = [
    headerHtml(report),
    scoreHtml(report, view),
    // A report on another copy of the table gets no list: its wording would be this table's.
    todoHtml(view.matches ? todoList(report, table) : null),
    openHtml(criteria, view),
    doneHtml(criteria, view),
    applicationsHtml(report),
    outcomesHtml(report),
    historyHtml(report, view),
    spotCheckHtml(report, view),
    observationsHtml(report),
    scopeHtml(report),
  ].filter(Boolean).join('\n');
  return [
    '<!doctype html>\n<html lang="en">\n<head>\n',
    `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy()}">\n`,
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="light dark">\n',
    `<title>${documentTitle(report)}</title>\n`,
    '<style>', CSS, '</style>\n</head>\n<body>\n<main>\n',
    body,
    '\n</main>\n',
    '</body>\n</html>\n',
  ].join('');
}
