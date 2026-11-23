// Finishing a report (spec: Portable local reports). One step scores and
// validates a draft and writes the JSON, Markdown and HTML together into a new
// directory, so an agent cannot hand over a report that skipped validation.
// This is the only place full validation runs (it needs the checkout); the
// renderers and the `render` command trust a finished report.
//
// Before validating, it gives the report its identity (`reportId`, a UUID) and
// provenance (the skill, the table's hash, the generator and the run), and
// redacts every string but the identifiers validation re-checks exactly
// (application ids and directories, the named applications, criterion and
// disjunct ids, a score's skipped applications, audit
// paths naming tracked files or directories, the repository), which the
// renderings and the index redact in turn. After writing, it rebuilds the
// output directory's history index (lib/history-index.mjs), best effort.
//
// All three files are written into a temporary directory, which is renamed into
// place in one step: renaming three files one by one cannot be undone halfway,
// renaming one directory can be all or nothing. Earlier reports are never
// touched, and on any failure no report directory, partial or whole, is left
// behind (an output directory created for the write may remain, empty).
import { randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { compareReports } from './compare.mjs';
import { INDEX_FILES, writeIndex } from './history-index.mjs';
import { renderHtml } from './html.mjs';
import { rankProposals, withReach } from './proposals.mjs';
import { provenanceFor, RUN_KEYS, runErrors } from './provenance.mjs';
import { redactReport, redactText, trackedPathIn } from './redact.mjs';
import { outcomesFor } from './outcomes.mjs';
import { renderMarkdown } from './render.mjs';
import { SCHEMA_VERSION } from './report.mjs';
import { schemaErrors } from './schema.mjs';
import { entryKey, scoreReport } from './score.mjs';
import { spotCheckFor } from './spotcheck.mjs';
import { byId } from './table.mjs';
import { bridgeFor, trendFrom } from './trend.mjs';
import { auditPathErrors, shapeErrors, unreachableErrors, validateReport } from './validate.mjs';

export const REPORT_FILES = Object.freeze({ json: 'readiness.json', md: 'readiness.md', html: 'readiness.html' });
const major = (version) => String(version ?? '').split('.')[0];

/** Earlier finished reports in `outDir`, oldest first (finish time, then directory name). */
function readEarlier(outDir, fs) {
  if (!fs.existsSync(outDir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const file = join(outDir, entry.name, REPORT_FILES.json);
    if (!fs.existsSync(file)) continue;
    let report = null;
    try {
      report = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      report = null;
    }
    found.push({ dir: entry.name, report });
  }
  const time = (r) => (typeof r?.finishedAt === 'string' ? r.finishedAt : '');
  return found.sort((a, b) => time(a.report).localeCompare(time(b.report)) || a.dir.localeCompare(b.dir));
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Usable for history and changes: this schema major, and every field they read has its type. */
function isUsable(report) {
  if (!isObj(report) || major(report.schemaVersion) !== major(SCHEMA_VERSION)) return false;
  if (!isObj(report.scores) || !isObj(report.audit)) return false;
  return [report.inventory, report.verdicts].every((list) => Array.isArray(list) && list.every(isObj));
}

/** What every history entry records about an earlier report, readable or not. */
// Values copied from an earlier report's file are kept only with the type a
// report gives them: a renderer must never meet an object where it expects text.
const str = (v) => (typeof v === 'string' ? v : null);
const levelOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);

function identity(report) {
  return {
    reportId: str(report?.reportId),
    revision: str(report?.revision?.commit),
    finishedAt: str(report?.finishedAt),
    tableVersion: str(report?.tableVersion),
    // The earlier report's own table hash: `trend` is relative to the new report,
    // so without it two earlier table-break reports of one version could not be told apart.
    tableSha256: str(report?.provenance?.table?.sha256),
  };
}

const unreadable = (report) => ({ ...identity(report), level: null, rate: null, comparable: false, trend: 'none', unreadable: true });

/** The history entry for one earlier report, judged against the new one. */
function historyEntry({ report }, current) {
  if (!isUsable(report)) return unreadable(report);
  const general = report.scores.general;
  try {
    const comparison = compareReports(report, current);
    return {
      ...identity(report),
      level: levelOf(general?.level),
      rate: str(general?.rate?.display),
      // `comparable` stays beside `trend`: it is what `trend` falls back on.
      comparable: comparison.equivalent,
      trend: trendFrom(comparison),
      unreadable: false,
    };
  } catch {
    // A field compareReports reads has the wrong shape: one bad earlier report
    // degrades to an unreadable entry instead of blocking every later finish.
    return unreadable(report);
  }
}

/** Entries whose result differs from the most recent comparable earlier report. */
function changesSince(earlier, history, current) {
  for (let i = earlier.length - 1; i >= 0; i -= 1) {
    if (!history[i].comparable) continue;
    const typed = earlier[i].report.verdicts.filter((v) => typeof v.criterion === 'string' && (v.app == null || typeof v.app === 'string') && typeof v.result === 'string');
    const before = new Map(typed.map((v) => [entryKey(v.criterion, v.app), v.result]));
    const since = history[i].revision;
    return current.verdicts
      .filter((v) => before.has(entryKey(v.criterion, v.app)) && before.get(entryKey(v.criterion, v.app)) !== v.result)
      .map((v) => ({ criterion: v.criterion, app: v.app ?? null, from: before.get(entryKey(v.criterion, v.app)), to: v.result, since }));
  }
  return [];
}

/** The name of a new report directory: finish time and short commit, never an existing name. */
function newDirName(outDir, report, fs) {
  const stamp = report.finishedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const base = `readiness-${stamp}-${(report.revision?.commit ?? 'nocommit').slice(0, 8)}`;
  let name = base;
  for (let n = 2; fs.existsSync(join(outDir, name)); n += 1) name = `${base}-${n}`;
  return name;
}

/** A path with symlinks resolved as far as it exists, so a link cannot hide that it is inside the repository. */
function realOf(path, fs) {
  const missing = [];
  let at = resolve(path);
  while (!fs.existsSync(at) && dirname(at) !== at) {
    missing.unshift(basename(at));
    at = dirname(at);
  }
  return join(fs.realpathSync(at), ...missing);
}

/** The `files` in `dir` that are tracked files of the assessed repository, as repository paths. */
function trackedIn({ repoRoot, tree, dir, files, fs }) {
  if (!repoRoot) return [];
  const tracked = new Set(tree.files ?? []);
  const root = realOf(repoRoot, fs);
  const real = realOf(dir, fs);
  return files
    .map((file) => relative(root, join(real, file)).split(sep).join('/'))
    .filter((rel) => tracked.has(rel));
}

/** Tracked files of the assessed repository the new report would overwrite. */
const trackedCollisions = ({ outDir, name, ...rest }) => trackedIn({ ...rest, dir: join(outDir, name), files: Object.values(REPORT_FILES) });

function writeAll({ outDir, name, files, fs }) {
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = fs.mkdtempSync(join(outDir, '.readiness-tmp-'));
  try {
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(join(tmp, file), text);
    fs.renameSync(tmp, join(outDir, name));
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

const summaryOf = (score) => (score ? { level: score.level, rate: score.rate.display } : null);

/**
 * Score, validate and write a draft report. Returns { ok: true, dir, paths,
 * levels, reportId, index, warnings } or { ok: false, errors }; on failure
 * nothing is written. `now`, `newId` and `fs` are injectable so tests can fix
 * the clock and the identifier and fail a write; `generator` records what
 * finished the report ("finishReport", or "readiness.mjs report" from the command).
 */
export function finishReport(options) {
  // Every error and warning is redacted like report text: no secret, and no checkout or home path.
  const clean = redactText({ checkout: options.tree?.localPaths });
  // A declared system that did not answer stops the run before anything else is judged.
  const unreachable = unreachableErrors(options.draft?.audit);
  if (unreachable.length) return { ok: false, errors: unreachable.map(clean) };
  // Audit paths are checked before redaction, which would rewrite an absolute one.
  const shape = [...shapeErrors(options.draft), ...runErrors(options.draft?.run)];
  if (!shape.length) shape.push(...auditPathErrors(options.draft.audit, options.tree));
  if (shape.length) return { ok: false, errors: shape.map(clean) };
  let result;
  try {
    result = finishValid(options);
  } catch (err) {
    result = { ok: false, errors: [`the report could not be finished: ${err.message}`] };
  }
  return result.ok ? { ...result, warnings: result.warnings.map(clean) } : { ...result, errors: result.errors.map(clean) };
}

/** The draft's run metadata, keeping only the run keys. */
const runOf = (run) => Object.fromEntries(RUN_KEYS.filter((k) => typeof run?.[k] === 'string').map((k) => [k, run[k]]));

/**
 * The lists a draft may leave out, written as empty (and a verdict's skip as
 * null), so every finished report has the shape report.schema.json requires.
 * Validation reads an absent one as empty, so filling it changes no verdict.
 */
function withDefaults(report) {
  for (const k of ['named', 'proposals']) if (!(k in report)) report[k] = [];
  if (!('developerAdded' in report.audit)) report.audit.developerAdded = [];
  for (const v of report.verdicts) {
    for (const k of ['overrides', 'checked']) if (!(k in v)) v[k] = [];
    if (!('skip' in v)) v.skip = null;
  }
  return report;
}

/** The finished report, before history: identity and provenance first, the draft's `run` folded into provenance. */
function identified(draft, { table, now, newId, generator }) {
  const { run, ...rest } = withDefaults(structuredClone(draft));
  const report = { schemaVersion: rest.schemaVersion, reportId: null, finishedAt: null, provenance: null, ...rest };
  report.reportId = newId();
  report.finishedAt = now().toISOString();
  report.provenance = provenanceFor({ table, generator, run: runOf(run) });
  return report;
}

function finishValid({ draft, table, tree, outDir, repoRoot = null, now = () => new Date(), newId = randomUUID, generator = 'finishReport', fs = nodeFs }) {
  let report = identified(draft, { table, now, newId, generator });
  report.scores = scoreReport(report, table);
  // Each proposal's reach is the helper's, replacing any the draft carries.
  withReach(report, byId(table));
  // Earlier reports were redacted when they were finished, so the new one is
  // compared in its redacted form too: compared as written, a secret-shaped
  // methodology value would make the same assessment incomparable with itself,
  // and the history would disagree with the index, which reads the files.
  const isTracked = trackedPathIn(tree);
  const checkout = tree.localPaths ?? [];
  report = redactReport(report, { isTracked, checkout });
  const earlier = readEarlier(outDir, fs);
  report.earlierReports = earlier.map((e) => historyEntry(e, report));
  report.changes = changesSince(earlier, report.earlierReports, report);
  // Always written (null when no pair qualifies), replacing any the draft carries.
  report.bridge = bridgeFor(report, earlier.map((e, i) => ({ report: e.report, entry: report.earlierReports[i] })));
  // Always written (with no base when none qualifies), replacing any the draft carries.
  report.spotCheck = spotCheckFor(report, earlier.filter((e) => isUsable(e.report)).map((e) => e.report), table);
  // Computed from the redacted records, which the report keeps, so a reader
  // recomputes the same signals from it; any window or signals the draft states are replaced.
  report.outcomes = outcomesFor(report, tree.committedAt ?? null);
  // Values copied from earlier files are redacted again (redaction is idempotent).
  report = redactReport(report, { isTracked, checkout });
  const { valid, errors } = validateReport(report, { table, tree });
  if (!valid) return { ok: false, errors };
  // Ordered after validation, so its errors name each proposal by its index in the draft.
  report.proposals = rankProposals(report.proposals, table);
  // The backstop for any shape validation does not name: a finished report
  // always conforms to the schema the skill publishes.
  const nonConforming = schemaErrors(report);
  if (nonConforming.length) return { ok: false, errors: nonConforming.map((e) => `the report would not conform to references/report.schema.json: ${e}`) };
  const name = newDirName(outDir, report, fs);
  const collisions = trackedCollisions({ repoRoot, tree, outDir, name, fs });
  if (collisions.length) return { ok: false, errors: collisions.map((f) => `${f} is a tracked file of the assessed repository; choose an output directory outside it`) };
  const files = {
    [REPORT_FILES.json]: `${JSON.stringify(report, null, 2)}\n`,
    [REPORT_FILES.md]: renderMarkdown(report, { table }),
    [REPORT_FILES.html]: renderHtml(report, { table }),
  };
  try {
    writeAll({ outDir, name, files, fs });
  } catch (err) {
    return { ok: false, errors: [`writing the report failed: ${err.message}`] };
  }
  const dir = resolve(outDir, name);
  return {
    ok: true,
    dir,
    reportId: report.reportId,
    paths: Object.fromEntries(Object.entries(REPORT_FILES).map(([k, file]) => [k, join(dir, file)])),
    index: Object.fromEntries(Object.entries(INDEX_FILES).map(([k, file]) => [k, resolve(outDir, file)])),
    levels: { general: summaryOf(report.scores.general) },
    warnings: rebuildIndex({ outDir, repoRoot, tree, fs }),
  };
}

/**
 * Rewrite the history index from every readable report now in `outDir`, unless
 * an index file is a tracked file of the assessed repository (or one this tool
 * did not write, which writeIndex checks); returns warnings, never throws.
 */
function rebuildIndex({ outDir, repoRoot, tree, fs }) {
  let readable;
  let tracked;
  try {
    tracked = trackedIn({ repoRoot, tree, dir: outDir, files: Object.values(INDEX_FILES), fs }).map((rel) => rel.split('/').at(-1));
    readable = readEarlier(outDir, fs).filter((e) => isUsable(e.report));
  } catch (err) {
    return [`the history index was not rewritten: ${err.message}; the report itself was written`];
  }
  return writeIndex({ outDir, readable, fs, tracked, checkout: tree.localPaths });
}
