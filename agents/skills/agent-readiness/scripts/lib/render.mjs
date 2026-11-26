// Markdown rendering of a finished report, for terminals, pull-request
// comments and agents. It needs no checkout and does not re-run validation
// (lib/renderable.mjs is all it checks), so it cannot trust a field to hold
// what validation would have pinned: a readiness.json can be hand-edited or
// received from elsewhere. So it renders the report redacted whole (redactAll,
// identifiers included), and escapes every value it prints, numbers and
// enumerations too. Text from the repository or the assessor goes through
// markdownText (redacted again, and escaped).
import { escapeMarkdown, markdownText, redactAll } from './redact.mjs';
import { BAND_RULE, DOCUMENT_LABEL, NO_OUTCOMES, OUTCOMES_HEADING, OUTCOMES_INTRO, reachText, readOutcomes, repositoryText, runText, selectionText, SIGNAL_LABEL, SIGNALS, signalText, windowText } from './report-text.mjs';

export { BAND_RULE, LEVEL_RULE, repositoryText, runText, selectionText } from './report-text.mjs';
import { assertRenderable } from './renderable.mjs';
import { START_HERE_INTRO, START_HERE_PROPOSED, STATE_WORD, TODO_INTRO, todoList, todoSummary } from './todo.mjs';
import { NO_SPOT_CHECK, noBaseText, readSpotCheck, SPOT_INTRO, STATES } from './spotcheck.mjs';
import { BRIDGE_LABEL, BRIDGE_NOTE, bridgeAxisText, tablesOf, trendOf } from './trend.mjs';
import { RESULT, explain, locations, missingPartParts, plainSentence, resultKind, sentence, statusLabel, tableView, whereText } from './ways.mjs';

// `cell` for text from the repository or the assessor, application ids included
// (redacted and escaped); `id` for every other value, such as criterion ids,
// groups, skip kinds, results, rates and counts (escaped; the whole report was
// already redacted).
const cell = (value) => markdownText(value ?? '');
const id = (value) => escapeMarkdown(value ?? '');

const rateText = (rate) => (rate ? id(rate.display) : 'no scored criteria');
const skipText = (s) => `${id(s.criterion)}${s.app ? ` on ${cell(s.app)}` : ''}: ${id(s.kind)}${s.system ? `, ${id(s.system)}` : ''}`;

function axisLines(name, score) {
  if (!score) return [`- **${name}:** not assessed`];
  const lines = [
    `- **${name}:** level ${id(score.level)}, ${rateText(score.rate)} of criteria pass (${Object.keys(score.criteria).length} scored criteria; entries: ${id(score.pass)} pass, ${id(score.fail)} fail, ${score.skips.length} skipped)`,
    `  - by category: ${Object.entries(score.categories).map(([g, r]) => `${id(g)} ${rateText(r)}`).join('; ')}`,
    `  - not checked: ${score.couldNotCheck.length ? score.couldNotCheck.map((c) => `${id(c.criterion)} (${id(c.entries)} ${c.entries === 1 ? 'entry' : 'entries'}, ${id(c.system)})`).join('; ') : 'none'}`,
    `  - skipped: ${score.skips.length}${score.skips.length ? ` (${score.skips.map(skipText).join('; ')})` : ''}`,
    `  - counted entries by tag: tree ${id(score.tags.tree)}, history ${id(score.tags.history)}, forge ${id(score.tags.forge)}`,
  ];
  if (score.parts) {
    const part = (p) => `${rateText(p.rate)} over ${id(p.criteria)} criteria (entries: ${id(p.pass)} pass, ${id(p.fail)} fail)`;
    lines.push(`  - repository scope: ${part(score.parts.repo)}; application scope: ${part(score.parts.app)}`);
  }
  return lines;
}

/**
 * One way as an item: "1. Met · in the repository · test_isolation.d1. Found: <finding>.",
 * or its status and id alone ("Met · <id>.") when the table cannot number it. Each
 * item ends with a full stop. A way that wasn't checked has no finding: its status
 * names the cause ("Not checked (no forge access)"). Nor does one whose finding is
 * the summary, in the column beside it.
 */
function itemText(w) {
  const label = w.pos ? `${w.pos.n}. ${statusLabel(w)} · ${whereText(locations(w.way))} · ${w.id}` : `${statusLabel(w)} · ${w.id}`;
  return sentence(w.found ? `${label}. Found: ${w.found}` : label);
}

/**
 * An entry in plain words (lib/ways.mjs): the line and its detail, when it has
 * any (the Result column and the ways' statuses carry the rest), then each way
 * in table order. A table cell holds no list, so the items follow in the same
 * cell, each ending with a full stop. A criterion that does not apply lists none.
 */
function detail(v, view) {
  const e = explain(v, view.criterion(v.criterion));
  const items = e.kind === 'na' ? '' : e.ways.map(itemText).join(' ');
  return [lineText(e), ...e.detail.map(plainSentence), items].filter(Boolean).join(' ');
}

/**
 * The entry's line as Markdown text. The Markdown has no override marker or
 * link, so an override's text is labelled with its id ("Override <id>: <text>");
 * every other line is the plain sentence.
 */
function lineText(e) {
  if (e.kind !== 'override') return e.line;
  const out = [];
  e.lineParts.forEach((p, i) => {
    if (typeof p === 'string') out.push(p);
    else if (p.table !== undefined) {
      const ref = e.lineParts[i + 1]?.ref;
      out.push(ref ? `Override ${ref}: ${p.table}` : p.table);
    }
  });
  return out.join('');
}

/** Applications passing out of those counted, per application-scope criterion, in table order. */
function coverageLines(report, table) {
  const entries = report.verdicts.filter((v) => v.app !== null && v.app !== undefined);
  if (!entries.length) return ['No application was assessed, so no application-scope criterion has entries.'];
  const scores = report.scores.general?.criteria ?? {};
  return table.criteria.filter((c) => c.scope === 'app' && entries.some((v) => v.criterion === c.id)).map((c) => {
    const s = scores[c.id];
    const total = entries.filter((v) => v.criterion === c.id).length;
    if (!s) return `- ${id(c.id)}: not scored (every entry skipped as not applying)`;
    const left = total - s.counted;
    return `- ${id(c.id)}: ${id(s.passed)} / ${id(s.counted)} applications pass${left > 0 ? ` (${left} skipped as not applying)` : ''}`;
  });
}

/** One to-do item: its state, what was found for each entry that did not pass, and the proposals for it. */
function todoItemLines(item, marker) {
  const count = item.scope === 'app' && item.counted > 0 ? ` (${id(item.passing)} of ${id(item.counted)} ${item.counted === 1 ? 'application passes' : 'applications pass'})` : '';
  const lines = [`${marker} **${id(item.title)}** (${id(item.criterion)}): ${STATE_WORD[item.state]}${count}`];
  if (item.state === 'pass' || item.state === 'na') return marker === '-' ? lines : [...lines, ...item.notes.map((f) => `   - ${f.app ? `${cell(f.app)}: ` : ''}${cell(f.summary)}`)];
  for (const f of item.findings.filter((x) => x.summary)) lines.push(`   - ${f.app ? `${cell(f.app)}: ` : ''}${cell(f.summary)}`);
  for (const g of item.gaps) for (const p of g.missing) lines.push(`   - ${g.app ? `${cell(g.app)}: ` : ''}${cell(plainSentence(missingPartParts(p)))}`);
  if (item.howToCheck) lines.push(`   - ${id(item.howToCheck)}`);
  for (const p of item.proposals) lines.push(`   - Proposed: ${cell(p.summary)} Done when: ${cell(p.acceptance)}. Effort: ${cell(p.effort)}.`);
  return lines;
}

/** The to-do list the report leads with: the start-here items in order, then the rest by category. */
function todoLines(todo) {
  if (!todo) return [];
  const s = todo.startHere;
  const lines = [todoSummary(todo), ''];
  if (s.items.length) {
    lines.push('## Start here', '', START_HERE_INTRO, ...(s.status === 'proposed' ? ['', START_HERE_PROPOSED] : []), '');
    s.items.forEach((item, i) => lines.push(...todoItemLines(item, `${i + 1}.`)));
    lines.push('');
  }
  lines.push('## To do', '');
  if (!todo.groups.length) lines.push('Nothing else is open.', '');
  else {
    lines.push(TODO_INTRO, '');
    for (const g of todo.groups) lines.push(`### ${id(g.group)}`, '', ...g.items.flatMap((item) => todoItemLines(item, '-')), '');
  }
  return lines;
}

function header(report) {
  const rev = report.revision ?? {};
  const clean = rev.clean === true ? 'clean tree' : rev.clean === false ? 'tree differed from the commit' : 'tree state unknown';
  const p = report.provenance ?? {};
  return [
    '# Agentic readiness report',
    '',
    `Report ${id(report.reportId)}. Revision ${id(rev.commit ?? 'unknown')} (${clean}). ${report.finishedAt ? `Finished ${id(report.finishedAt)}` : 'Not finished'}. Table ${cell(report.tableVersion)}.`,
    '',
    `Repository: ${cell(repositoryText(report.repository))}.`,
    '',
    `Made by ${cell(p.skill?.name)} ${cell(p.skill?.version)} (${cell(p.generator)}), schema ${cell(report.schemaVersion)}, criteria table sha256 ${cell(p.table?.sha256)}. Run: ${cell(runText(p.run))}.`,
    '',
    `Roots: ${report.audit.roots.map(cell).join(', ')}. Exclusions: ${report.audit.exclusions.map(cell).join(', ') || 'none'}. Declared hosted systems: ${report.audit.hosted.map((h) => cell(`${h.kind} ${h.instance}`)).join(', ') || 'none'}. Verification scope: ${report.audit.verification ? cell(JSON.stringify(report.audit.verification)) : 'none'}.`,
    '',
  ];
}

/** An earlier report's figures, marked when it stands on another table or is not comparable. */
function entryText(e) {
  if (e.unreadable) return 'unreadable';
  const trend = trendOf(e);
  const mark = trend === 'table-break' ? ` (earlier table (${cell(e.tableVersion ?? '?')}))` : trend === 'none' ? ' (not comparable)' : '';
  return `level ${cell(e.level)}, ${cell(e.rate)}${mark}`;
}

/**
 * Where the criteria table changed: between consecutive reports on the trend
 * (comparable and table-break entries, then this report) that stand on
 * different tables. The break into this report's table carries the bridge.
 */
function tableChangeLines(report, earlier) {
  const onTrend = earlier.filter((e) => !e.unreadable && trendOf(e) !== 'none');
  const tables = tablesOf(report, onTrend);
  const ids = onTrend.map((e) => e.reportId ?? 'unknown').concat([report.reportId]);
  const lines = [];
  // The last break into this report's segment carries the bridge, even when
  // comparable reports were finished after it.
  const self = tables.at(-1)?.segment;
  let into = -1;
  for (let i = 1; i < tables.length; i += 1) {
    const [from, to] = [tables[i - 1], tables[i]];
    if (from.segment === to.segment) continue;
    const what = from.version === to.version ? `was edited (${cell(from.version ?? '?')}, same version, another table hash)` : `changed from ${cell(from.version ?? '?')} to ${cell(to.version ?? '?')}`;
    lines.push(`- The criteria table ${what} after report ${cell(ids[i - 1])}.`);
    if (to.segment === self) into = lines.length;
  }
  if (into >= 0) lines.splice(into, 0, ...bridgeLines(report));
  return lines;
}

/** The bridge pair at a table change; nothing when the report records none. */
function bridgeLines(report) {
  const b = report.bridge;
  if (!b || typeof b !== 'object' || !Array.isArray(b.axes)) return [];
  const axes = b.axes.filter((a) => a && typeof a === 'object').map((a) => cell(bridgeAxisText(a)));
  if (!axes.length) return [];
  return [`  - ${BRIDGE_LABEL} (${cell(b.tableVersions?.from ?? '?')} → ${cell(b.tableVersions?.to ?? '?')}, against report ${cell(b.reportId ?? 'unknown')}): ${axes.join('; ')}. ${BRIDGE_NOTE}`];
}

function historyLines(report) {
  const earlier = report.earlierReports ?? [];
  const changes = report.changes ?? [];
  const lines = [];
  if (earlier.length) {
    lines.push('## Earlier reports', '');
    for (const e of earlier) {
      // Every value here was read from a file in the output directory: redacted and escaped like report text.
      lines.push(`- ${cell(e.finishedAt ?? 'unknown time')} · report ${cell(e.reportId ?? 'unknown')} · ${cell(e.revision ?? 'unknown')} · table ${cell(e.tableVersion ?? '?')}: ${entryText(e)}`);
    }
    lines.push(...tableChangeLines(report, earlier));
    lines.push('');
  }
  if (changes.length) {
    lines.push('## Changes since the last comparable report', '');
    for (const c of changes) lines.push(`- ${id(c.criterion)}${c.app ? ` on ${cell(c.app)}` : ''}: ${cell(c.from)} → ${cell(c.to)} (since ${cell(c.since)})`);
    lines.push('');
  }
  return lines;
}

// A state is one of four fixed strings, printed as written; anything else is report text.
const stateText = (state) => (STATES.includes(state) ? state : cell(state));

/** One spot-check entry: its states, then the holding disjuncts of a PASS or the skip condition of a does-not-apply skip. */
function spotEntryLine(e) {
  const parts = [`- ${id(e.criterion)} (${e.app === null || e.app === undefined ? 'repository' : cell(e.app)}): ${stateText(e.from)} → ${stateText(e.to)}.`];
  const holding = Array.isArray(e.holding) ? e.holding.filter((d) => d && typeof d === 'object') : [];
  if (holding.length) parts.push(`Holds: ${holding.map((d) => `${cell(d.id)}: ${cell(d.found)}`).join('; ')}.`);
  if (typeof e.skipCondition === 'string') parts.push(`Skip condition: ${cell(e.skipCondition)}.`);
  if (typeof e.summary === 'string') parts.push(`Summary: ${cell(e.summary)}`);
  return parts.join(' ');
}

/** The "Check these by hand" section, the reason none could be made, or that the report records none. */
function spotCheckLines(report) {
  const s = readSpotCheck(report);
  if (!s) return ['## Spot-check', '', NO_SPOT_CHECK, ''];
  if (!s.base) return ['## Check these by hand', '', noBaseText(s.noBase), ''];
  const apps = (list) => (list.length ? list.map(cell).join(', ') : 'none');
  return [
    '## Check these by hand',
    '',
    `${SPOT_INTRO} Base: report ${cell(s.base.reportId ?? 'unknown')}, revision ${cell(s.base.revision ?? 'unknown')}, finished ${cell(s.base.finishedAt ?? 'unknown')}.`,
    '',
    ...(s.entries.length ? s.entries.map(spotEntryLine) : ['No entry changed since the base in a way that can raise a score.']),
    '',
    `Removed since the base: ${apps(s.removedApplications)}.`,
    '',
    `Added since the base: ${apps(s.addedApplications)}.`,
    '',
  ];
}

/** The outcome signals beside the level, or that the report records none. */
function outcomeLines(report) {
  const o = readOutcomes(report);
  if (!o) return [`## ${OUTCOMES_HEADING}`, '', NO_OUTCOMES, ''];
  const window = windowText(o.window, cell);
  return [
    `## ${OUTCOMES_HEADING}`,
    '',
    OUTCOMES_INTRO,
    '',
    ...SIGNALS.map((k) => `- **${SIGNAL_LABEL[k]}:** ${signalText(k, o.signals[k], cell)}`),
    ...(window ? ['', window] : []),
    '',
  ];
}

/** One proposal, with its reach and moves. */
function proposalLine(p) {
  const review = p.requiresReview ? 'requires separate specification review and human approval' : 'normal review';
  const tail = `${cell(p.summary)} Acceptance: ${cell(p.acceptance)} Effort: ${cell(p.effort)}. Risk trigger: ${cell(p.riskTrigger ?? 'none')}. Review: ${review}.`;
  const label = p.kind === 'document' ? ` (${DOCUMENT_LABEL})` : '';
  const reach = reachText(p);
  const apps = Array.isArray(p.moves) && p.moves.length ? p.moves.map(cell).join(', ') : '';
  const moves = reach ? `moves ${cell(reach)}${apps ? ` (${apps})` : ''}. ` : apps ? `moves ${apps}. ` : '';
  return `- ${cell(p.criterion)}${label}: ${moves}${tail}`;
}

/** The proposals, in the order the report records (finishReport ranks them). */
function proposalLines(report) {
  if (!report.proposals?.length) return [];
  return ['## Proposals', '', ...report.proposals.map((p) => proposalLine(p)), ''];
}

/**
 * Render a finished report to Markdown. Needs only the report and the table it
 * was finished against (lib/renderable.mjs); throws for anything else.
 */
export function renderMarkdown(finished, { table }) {
  assertRenderable(finished, table);
  const report = redactAll(finished);
  const selected = report.inventory.filter((a) => a.selection !== 'not-selected').map((a) => a.id);
  const view = tableView(report, table);
  const lines = [
    ...header(report),
    '',
    // A report on another copy of the table gets no list: its wording would be this table's.
    ...todoLines(view.matches ? todoList(report, table) : null),
    '## Scores',
    '',
    BAND_RULE,
    '',
    ...axisLines('Readiness', report.scores.general),
    `- **Assessed applications:** ${selected.length} of ${report.inventory.length} inventoried, ${id(selectionText(report))}: ${selected.map(cell).join(', ') || 'none'}`,
    `- **Git history:** ${report.history ? (report.history.full ? 'full clone' : `not full (${cell(report.history.reason)}); history criteria may be skipped`) : 'not recorded'}`,
    '',
    ...outcomeLines(report),
    ...historyLines(report),
    ...spotCheckLines(report),
    // Coverage reads application scope from the table, so only a report on this very table gets the section.
    ...(view.matches ? [
      '## Application coverage',
      '',
      'Applications passing out of those assessed, per application-scope criterion; a does-not-apply skip is not counted.',
      '',
      ...coverageLines(report, table),
      '',
    ] : []),
    '## Applications',
    '',
    '| Application | Stack | Size | Has code | Selection |',
    '| --- | --- | ---: | --- | --- |',
    ...report.inventory.map((a) => `| ${cell(a.id)} | ${id(a.stack)} | ${id(a.size)} | ${a.sampleable ? 'yes' : 'no'} | ${id(a.selection)} |`),
    '',
    '## Verdicts',
    '',
    ...(view.note ? [cell(view.note), ''] : []),
    '| Criterion | Application | Result | Detail | What we found |',
    '| --- | --- | --- | --- | --- |',
    ...report.verdicts.map((v) => `| ${id(v.criterion)} | ${cell(v.app ?? '')} | ${id(RESULT[resultKind(v)] ?? v.result)} | ${cell(detail(v, view))} | ${cell(v.summary)} |`),
    '',
    '## Observations',
    '',
    ...report.observations.map((o) => `- **${cell(o.id)}:** ${o.evidence.map(cell).join('; ')}`),
    '',
  ];
  lines.push(...proposalLines(report));
  return `${lines.filter((l, i, all) => !(l === '' && all[i - 1] === '')).join('\n')}\n`;
}
