// The criteria table and its changelog as Markdown, for people to read: every
// field of every criterion, by group in table order, then the
// observations, then the changelog entries, newest first. Pure: the same table
// and changelog give the same text. The `criteria` command prints it (cli.mjs).
import { startHereOf, systemsOf, tableSha256 } from './table.mjs';

/** The fields rendered by name; any other field a criterion has is rendered after them, as JSON. */
const KNOWN = new Set(['id', 'title', 'scope', 'tag', 'group', 'reason', 'source', 'disjuncts', 'parts', 'overrides', 'skip', 'thenSkip']);

const code = (text) => `\`${text}\``;
const where = (d) => (d.where === 'in-tree' ? 'in-tree' : `${d.where}: ${systemsOf(d.system).join(' and ')}`);
const skipLine = (label, s) => `- ${label} (${s.kind}${systemsOf(s.system).length ? `, ${systemsOf(s.system).join(' and ')}` : ''}): ${s.condition}`;

function criterionLines(c) {
  const lines = [
    `#### ${c.title ? `${c.title} (${code(c.id)})` : code(c.id)}`,
    '',
    `- Scope: ${c.scope}; tag: ${c.tag}; group: ${c.group}`,
    `- PASS if any of these holds:`,
    ...c.disjuncts.map((d) => `  - ${code(d.id)} (${where(d)}): ${d.text}`),
  ];
  if (c.parts) lines.push('- Parts:', ...c.parts.map((p) => `  - ${code(p.id)}: ${p.text}`));
  if (c.overrides.length) lines.push('- FAIL even so if:', ...c.overrides.map((o) => `  - ${code(o.id)}: ${o.text}`));
  else lines.push('- Overriding FAIL conditions: none');
  lines.push(c.skip ? skipLine('Skip', c.skip) : '- Skip: none');
  if (c.thenSkip) lines.push(skipLine('Then skip', c.thenSkip));
  lines.push(`- Reason: ${c.reason}`, `- Source: ${c.source}`);
  for (const key of Object.keys(c).filter((k) => !KNOWN.has(k))) lines.push(`- ${code(key)}: ${code(JSON.stringify(c[key]))}`);
  return [...lines, ''];
}

function tableLines(table) {
  const lines = [];
  const start = startHereOf(table);
  if (start.length) lines.push(`## Start here (${table.startHere.status})`, '', 'A report lists these first, in this order.', '', ...start.map((id, i) => `${i + 1}. ${code(id)}`), '');
  lines.push('## Criteria', '');
  for (const group of [...new Set(table.criteria.map((c) => c.group))]) {
    lines.push(`### ${group}`, '');
    for (const c of table.criteria.filter((x) => x.group === group)) lines.push(...criterionLines(c));
  }
  lines.push('## Observations', '', 'Reported with evidence, never scored.', '');
  if (table.observations.length === 0) lines.push('None.', '');
  for (const o of table.observations) lines.push(`- ${code(o.id)}: ${o.text}`);
  if (table.observations.length) lines.push('');
  return lines;
}

const versionKey = (v) => String(v).split('.').map(Number);
/** Entries by version, newest first. */
function newestFirst(entries) {
  return [...entries].sort((a, b) => {
    const [x, y] = [versionKey(a.version), versionKey(b.version)];
    return y[0] - x[0] || y[1] - x[1];
  });
}

function entryLines(e) {
  const lines = [`### ${e.version} (${e.date})`, '', ...String(e.summary).split('\n').map((l) => (l ? `> ${l}` : '>')), ''];
  if (e.criteria.length) {
    lines.push('Criteria:', '');
    for (const c of e.criteria) {
      const parts = [`- ${code(c.id)}: ${c.kind}`];
      if (c.reason) parts.push(`  - Reason: ${c.reason}`);
      if (c.source) parts.push(`  - Source: ${c.source}`);
      if (c.agreement) parts.push(`  - Agreement: ${c.agreement}`);
      if (c.note) parts.push(`  - Note: ${c.note}`);
      lines.push(...parts);
    }
    lines.push('');
  }
  if (e.observations.length) lines.push('Observations:', '', ...e.observations.map((o) => `- ${code(o.id)}: ${o.kind}`), '');
  lines.push(`Order of criteria or observations changed: ${e.reordered ? 'yes' : 'no'}`, '');
  return lines;
}

/**
 * The Markdown rendering of a loaded table and, when given, its changelog
 * (`{ entries }`); with none, the changelog section says so.
 */
export function renderCriteria(table, changelog = null) {
  const lines = [
    `# Criteria table ${table.tableVersion}`,
    '',
    `Rendered from the criteria table (sha256 ${tableSha256(table)}) by \`readiness.mjs criteria\`. The table file is the definition; this rendering is not.`,
    '',
    ...tableLines(table),
    '## Changelog',
    '',
  ];
  if (!changelog) lines.push('No changelog given.', '');
  else for (const e of newestFirst(changelog.entries)) lines.push(...entryLines(e));
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

/** A changelog's shape as far as rendering needs it; throws naming what is wrong. */
export function checkChangelog(changelog) {
  const fail = (m) => { throw new Error(`criteria changelog: ${m}`); };
  if (changelog === null || typeof changelog !== 'object' || !Array.isArray(changelog.entries)) fail('must be an object with an entries array');
  for (const e of changelog.entries) {
    if (typeof e?.version !== 'string' || typeof e.date !== 'string' || typeof e.summary !== 'string') fail(`entry ${e?.version}: needs a version, date and summary`);
    if (!Array.isArray(e.criteria) || !Array.isArray(e.observations)) fail(`entry ${e.version}: criteria and observations must be arrays`);
  }
  return changelog;
}
