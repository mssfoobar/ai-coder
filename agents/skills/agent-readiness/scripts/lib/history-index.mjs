// The history index of an output directory: index.json and index.html, listing
// every readable report in it, oldest first. Derived from the reports (each
// report's readiness.json is the record) and rebuilt after every finish, so it
// can always be thrown away and rebuilt. Writing it is best effort: a failure is
// a warning, never a failed or undone report. It never replaces a file it did
// not write: an index.json or index.html already in the directory is rewritten
// only when it is recognisably this tool's (indexWrittenByTool).
import { join } from 'node:path';
import { compareReports } from './compare.mjs';
import { redactText } from './redact.mjs';

// The index page's colours, the design system's light and dark roles.
const TOKENS_LIGHT = '--bg:#FFFFFF;--surface:#F8FAFC;--elevated:#F1F5F9;--fg:#09090B;--muted-fg:#71717A;--meta:#A1A1AA;--border:#E4E4E7;--border-strong:#D4D4D8;--accent:#F4F4F5;--accent-hover:#E4E4E7;--primary:#0369A1;--primary-fg:#FFFFFF;--success:#059669;--danger:#DC2626;--success-text:#047857;--danger-text:#DC2626;--warn-text:#A16207;--ring:#3B82F6;--shadow-sm:0 1px 2px 0 rgba(16,24,40,.05);--shadow-xl:0 10px 15px -3px rgba(0,0,0,.1),0 4px 6px -2px rgba(0,0,0,.05);color-scheme:light;';
const TOKENS_DARK = '--bg:#09090B;--surface:#18181B;--elevated:#1E293B;--fg:#FAFAFA;--muted-fg:#A1A1AA;--meta:#71717A;--border:#27272A;--border-strong:#3F3F46;--accent:#27272A;--accent-hover:#3F3F46;--primary:#0EA5E9;--primary-fg:#030712;--success:#6EE7B7;--danger:#F87171;--success-text:#6EE7B7;--danger-text:#F87171;--warn-text:#FDE047;--ring:#3B82F6;--shadow-sm:0 1px 2px 0 rgba(0,0,0,.4);--shadow-xl:0 10px 15px -3px rgba(0,0,0,.5);color-scheme:dark;';

export const INDEX_FILES = Object.freeze({ json: 'index.json', html: 'index.html' });
/** What marks an index.html as this tool's. */
export const INDEX_GENERATOR = '<meta name="generator" content="agent-readiness history index">';
/** The marker the skill wrote under its earlier name, ai-coder-readiness: an index it wrote is still this tool's. */
export const LEGACY_INDEX_GENERATOR = '<meta name="generator" content="ai-coder-readiness history index">';
const INDEX_KEYS = ['reportId', 'dir', 'finishedAt', 'revision', 'repository', 'tableVersion', 'schemaVersion', 'level', 'rate', 'comparable'];

const levelOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);

function repositoryOf(r, str) {
  const rep = r.repository;
  if (rep === null || typeof rep !== 'object') return null;
  return { id: str(rep.id), basis: str(rep.basis), remote: str(rep.remote) };
}

function equivalent(a, b) {
  try {
    return compareReports(a, b).equivalent;
  } catch {
    return false;
  }
}

/**
 * One row per readable report (`{dir, report}` as finish.mjs reads them, oldest
 * first). `comparable` says whether compareReports finds the report equivalent
 * to the newest one in the directory; the newest is compared with itself, so it
 * reads false only when its repository is unknown. Every string is redacted,
 * the `checkout` paths and the home path replaced.
 */
export function indexEntries(readable, { checkout = [] } = {}) {
  const text = redactText({ checkout });
  const str = (v) => (typeof v === 'string' ? text(v) : null);
  const newest = readable.at(-1)?.report;
  return readable.map(({ dir, report: r }) => ({
    reportId: str(r.reportId),
    dir: text(dir),
    finishedAt: str(r.finishedAt),
    revision: str(r.revision?.commit),
    repository: repositoryOf(r, str),
    tableVersion: str(r.tableVersion),
    schemaVersion: str(r.schemaVersion),
    level: levelOf(r.scores?.general?.level),
    rate: str(r.scores?.general?.rate?.display),
    comparable: equivalent(r, newest),
  }));
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
/** A link to a report's HTML beside the index: each path segment encoded, so a directory name cannot become a scheme. */
const hrefOf = (dir) => `./${encodeURIComponent(dir)}/readiness.html`;

function repoCell(rep) {
  if (!rep) return 'unknown';
  if (rep.basis === 'remote') return esc(rep.remote);
  if (rep.basis === 'root-commit') return `root commits <code>${esc(String(rep.id ?? '').slice(0, 19))}</code>`;
  return 'unknown';
}

/** The index as one self-contained page: no script, nothing loaded, the viewer's colour tokens. */
export function indexHtml(entries) {
  const rows = entries.map((e) => `<tr${e.comparable ? '' : ' class="nc"'}>`
    + `<td><a href="${esc(hrefOf(e.dir))}">${esc(e.finishedAt ?? e.dir)}</a></td>`
    + `<td><code>${esc(e.reportId ?? 'unknown')}</code></td>`
    + `<td><code>${esc(String(e.revision ?? 'unknown').slice(0, 12))}</code></td>`
    + `<td>${repoCell(e.repository)}</td>`
    + `<td class="num">${e.level === null ? '—' : `L${e.level}`}</td>`
    + `<td class="num">${esc(e.rate ?? '—')}</td>`
    + `<td>${esc(e.tableVersion ?? '?')}</td>`
    + `<td>${e.comparable ? 'yes' : 'no'}</td></tr>`).join('\n');
  const css = `:root{${TOKENS_LIGHT}}@media (prefers-color-scheme:dark){:root{${TOKENS_DARK}}}`
    + 'body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}'
    + 'main{max-width:1100px;margin:0 auto;padding:24px 32px}h1{font-size:20px;margin:0 0 4px}p{color:var(--muted-fg);margin:0 0 16px}'
    + 'table{border-collapse:collapse;width:100%;background:var(--surface);border:1px solid var(--border)}'
    + 'th,td{text-align:left;padding:8px 10px;border-top:1px solid var(--border);vertical-align:top}th{font-weight:600;color:var(--muted-fg)}'
    + '.num{text-align:right;font-variant-numeric:tabular-nums}code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace}'
    + 'a{color:var(--primary)}a:focus-visible{outline:2px solid var(--ring);outline-offset:2px}tr.nc td{color:var(--muted-fg)}';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
${INDEX_GENERATOR}
<title>Agentic readiness reports</title>
<style>${css}</style>
</head>
<body>
<main>
<h1>Agentic readiness reports</h1>
<p>${entries.length} ${entries.length === 1 ? 'report' : 'reports'} in this directory, oldest first. Comparable means the same repository and methodology as the newest report. This page is rebuilt from each report's readiness.json after every finish.</p>
<table>
<thead><tr><th scope="col">Finished (UTC)</th><th scope="col">Report</th><th scope="col">Revision</th><th scope="col">Repository</th><th scope="col" class="num">Level</th><th scope="col" class="num">Overall</th><th scope="col">Table</th><th scope="col">Comparable</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</main>
</body>
</html>
`;
}

/**
 * True when `text`, the content of index file `name`, is one this tool wrote:
 * an index.html carrying INDEX_GENERATOR (or LEGACY_INDEX_GENERATOR), or an index.json that is a non-empty
 * list of index rows (this tool never writes an empty one).
 */
export function indexWrittenByTool(name, text) {
  if (name === INDEX_FILES.html) return text.includes(INDEX_GENERATOR) || text.includes(LEGACY_INDEX_GENERATOR);
  let rows;
  try {
    rows = JSON.parse(text);
  } catch {
    return false;
  }
  return Array.isArray(rows) && rows.length > 0 && rows.every((r) => r !== null && typeof r === 'object' && !Array.isArray(r) && INDEX_KEYS.every((k) => k in r));
}

const listed = (names) => names.join(' and ');
const notRewritten = '; the history index was not rewritten; the report itself was written';

/**
 * Rewrite index.json and index.html in `outDir` from `readable`. Each file is
 * written under a temporary name and renamed into place. Neither is written
 * when either is a tracked file of the assessed repository (`tracked`, the
 * index file names that are) or an existing file this tool did not write.
 * Returns the warnings: empty when both were written. When the first rename
 * lands and the second fails, the warning names which file was rewritten.
 */
export function writeIndex({ outDir, readable, fs, tracked = [], checkout = [] }) {
  let tmp = null;
  const renamed = [];
  try {
    if (tracked.length) return [`${listed(tracked)} ${tracked.length > 1 ? 'are tracked files' : 'is a tracked file'} of the assessed repository${notRewritten}`];
    const foreign = Object.values(INDEX_FILES).filter((name) => fs.existsSync(join(outDir, name)) && !indexWrittenByTool(name, fs.readFileSync(join(outDir, name), 'utf8')));
    if (foreign.length) return [`${listed(foreign)} in the output directory ${foreign.length > 1 ? 'were' : 'was'} not written by this tool${notRewritten}`];
    const entries = indexEntries(readable, { checkout });
    tmp = fs.mkdtempSync(join(outDir, '.readiness-index-'));
    const files = { [INDEX_FILES.json]: `${JSON.stringify(entries, null, 2)}\n`, [INDEX_FILES.html]: indexHtml(entries) };
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(join(tmp, name), text);
    for (const name of Object.keys(files)) {
      fs.renameSync(join(tmp, name), join(outDir, name));
      renamed.push(name);
    }
    return [];
  } catch (err) {
    // The two renames are not one step: when only the second fails, say so, since the files now disagree.
    if (renamed.length) {
      const missed = Object.values(INDEX_FILES).filter((n) => !renamed.includes(n));
      return [`${listed(renamed)} was rewritten but ${listed(missed)} was not: ${err.message}; the two disagree until the next finish rewrites both; the report itself was written`];
    }
    return [`the history index (index.json, index.html) was not rewritten: ${err.message}; the report itself was written`];
  } finally {
    if (tmp) {
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch {
        // a leftover temporary directory starts with '.', so history ignores it
      }
    }
  }
}
