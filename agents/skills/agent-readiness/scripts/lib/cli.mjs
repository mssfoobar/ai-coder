// The helper's commands. `draft` only wraps createReport and `report` only
// wraps finishReport, so the library and the commands cannot disagree; `render`
// only wraps the two renderers, so it needs no repository and re-runs no
// validation; `criteria` prints the criteria table and its changelog as
// Markdown on stdout and writes no file.
//
//   node <skill>/scripts/readiness.mjs draft <scope.json> --repo <path> --out <draft.json> [--minimum]
//   node <skill>/scripts/readiness.mjs report <draft.json> --repo <path> --out <dir>
//   node <skill>/scripts/readiness.mjs render <readiness.json> --out <new dir>
//   node <skill>/scripts/readiness.mjs criteria [--table <path>] [--changelog <path>]
//   node <skill>/scripts/readiness.mjs minimum <draft.json> --repo <path>
//
// `draft --minimum` writes entries for the table's minimum list only, and
// `minimum` checks that draft, prints whether the project is on AI Coder and
// writes the record the team commits (lib/minimum.mjs).
// `draft` reads the frozen audit scope (`roots`, `exclusions`, `hosted`,
// `verification`, `developerAdded`, with optional `named` and `run`), writes a
// draft with every expected entry unresolved to a file that does not exist yet,
// and prints the applications it found. `report` prints the level and pass rate, the report id and
// the HTML path, and exits 0; a history index it could not rewrite is a
// `warning:` line on stderr, not a failure. `render` writes readiness.md and
// readiness.html into a directory it creates, prints both paths as given and exits 0.
// On any failure either prints each error on its own line and exits 1, having
// written nothing; on a usage error it prints the usage and exits 2.
import * as nodeFs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { redactText, withRealpath } from './redact.mjs';
import { finishReport, REPORT_FILES } from './finish.mjs';
import { renderHtml } from './html.mjs';
import { renderMarkdown } from './render.mjs';
import { checkChangelog, renderCriteria } from './criteria-md.mjs';
import { CHANGELOG_PATH, loadTable } from './table.mjs';
import { gitTree, readCommitted } from './tree.mjs';
import { SelectionError } from './inventory.mjs';
import { createReport } from './report.mjs';
import { auditPathErrors, unreachableErrors } from './validate.mjs';
import { EXCEPTIONS_PATH, RECORD_PATH, minimumErrors, minimumLines, minimumRecord, minimumResult, minimumTable, parseExceptions } from './minimum.mjs';
import { skillInfo } from './provenance.mjs';

const USAGE = [
  'usage: readiness.mjs draft <scope.json> --repo <path> --out <draft.json> [--minimum]',
  '       readiness.mjs report <draft.json> --repo <path> --out <dir>',
  '       readiness.mjs render <readiness.json> --out <new dir>',
  '       readiness.mjs criteria [--table <path>] [--changelog <path>]',
  '       readiness.mjs minimum <draft.json> --repo <path>',
].join('\n');

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A JSON object from a file, or null after printing why there is none. */
function readJson(path, err, fs) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(path, 'utf8'));
  } catch (e) {
    // A parse error quotes the file's text, so it is not repeated.
    err(`cannot read ${path}: ${e instanceof SyntaxError ? 'it is not valid JSON' : e.message}`);
    return null;
  }
  if (isObject(value)) return value;
  err(`${path} does not hold a JSON object (it holds ${value === null ? 'null' : Array.isArray(value) ? 'an array' : `a ${typeof value}`})`);
  return null;
}

/** The bundled table, or null after printing why it cannot be loaded. */
function bundledTable(err) {
  try {
    return loadTable();
  } catch (e) {
    err(`cannot load the skill's criteria table: ${e.message}`);
    return null;
  }
}

/** The repository's tree, or null after printing why it cannot be read. */
function readTree(repo, err) {
  try {
    return gitTree(repo);
  } catch (e) {
    err(`cannot read ${repo} as a git repository: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
    return null;
  }
}

/**
 * Write a draft for a frozen audit scope: the inventory, the selection and one
 * unresolved entry per criterion (and per selected application), for the
 * assessor to fill. Never overwrites a file.
 */
function draft(args, { out, err, fs }) {
  const [, scopePath] = args;
  const repo = option(args, '--repo');
  const outPath = option(args, '--out');
  if (!scopePath || scopePath.startsWith('--') || !repo || !outPath || outPath.startsWith('--') || repo.startsWith('--')) return usage(err);
  const clean = redactText({ checkout: withRealpath(resolve(repo)) });
  [out, err] = [out, err].map((write) => (line) => write(clean(line)));
  if (fs.existsSync(outPath)) {
    err(`${outPath} already exists; draft never overwrites a file, so choose a path that does not exist yet`);
    return 1;
  }
  const scope = readJson(scopePath, err, fs);
  if (scope === null) return 1;
  const tree = readTree(repo, err);
  if (!tree) return 1;
  const full = bundledTable(err);
  if (!full) return 1;
  const minimum = args.includes('--minimum');
  let table = full;
  if (minimum) {
    try {
      table = minimumTable(full);
    } catch (e) {
      err(e.message);
      return 1;
    }
  }
  const { named = [], run = {}, sampleSize, ...given } = scope;
  const audit = { roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [], ...given };
  const notScope = `${scopePath} is not an audit scope: its roots, exclusions, hosted, developerAdded and named must be lists`;
  // Checked here, not left to a TypeError: a string is iterable, so `developerAdded: "tools"` would add an application per letter.
  if (![audit.roots, audit.exclusions, audit.hosted, audit.developerAdded, named].every(Array.isArray)) {
    err(notScope);
    return 1;
  }
  const known = ['roots', 'exclusions', 'hosted', 'verification', 'developerAdded', 'named', 'run', 'sampleSize'];
  const unknown = Object.keys(scope).filter((k) => !known.includes(k));
  // The same path checks `report` makes, made now, so a bad scope is refused before the assessment and not after it.
  const problems = [...(unknown.length ? [`${scopePath} has ${unknown.length === 1 ? 'a key' : 'keys'} that an audit scope does not have (the keys are ${known.slice(0, -1).join(', ')})`] : []), ...auditPathErrors(audit, tree), ...unreachableErrors(audit)];
  if (problems.length) {
    for (const p of problems) err(p);
    return 1;
  }
  let created;
  try {
    // A sample size is passed on so that createReport refuses it, as it does for any caller.
    created = createReport({ table, tree, audit, named, run, ...(Object.hasOwn(scope, 'sampleSize') ? { sampleSize } : {}) });
    if (minimum) created.minimum = true;
  } catch (e) {
    if (!(e instanceof SelectionError) && !(e instanceof TypeError)) throw e;
    err(e instanceof SelectionError ? `selection: ${e.message}` : notScope);
    return 1;
  }
  try {
    fs.writeFileSync(outPath, `${JSON.stringify(created, null, 2)}\n`, { flag: 'wx' });
  } catch (e) {
    err(`cannot write ${outPath}: ${e.message}`);
    return 1;
  }
  const selected = created.inventory.filter((a) => a.selection !== 'not-selected');
  out(`applications: ${selected.length} of ${created.inventory.length} selected${selected.length ? ` (${selected.map((a) => a.id).join(', ')})` : ''}`);
  out(`entries: ${created.verdicts.length}`);
  out(`draft: ${outPath}`);
  return 0;
}

function report(args, { out, err, now, newId, fs }) {
  const [, draftPath] = args;
  const repo = option(args, '--repo');
  const outDir = option(args, '--out');
  if (!draftPath || !repo || !outDir) return usage(err);
  // Every printed line is redacted, the checkout's paths made relative and the home path [HOME]:
  // the path given until the tree is read, then the tree's, which add the repository's top level.
  // The tree is read first, so no line about the draft is printed before the top level is known.
  const raw = [out, err];
  const printers = (checkout) => {
    const clean = redactText({ checkout });
    return raw.map((write) => (line) => write(clean(line)));
  };
  [out, err] = printers(withRealpath(resolve(repo)));
  const tree = readTree(repo, err);
  if (!tree) return 1;
  [out, err] = printers(tree.localPaths);
  const draft = readJson(draftPath, err, fs);
  if (draft === null) return 1;
  const table = bundledTable(err);
  if (!table) return 1;
  const result = finishReport({ draft, table, tree, outDir, repoRoot: repo, generator: 'readiness.mjs report', fs, ...(now ? { now } : {}), ...(newId ? { newId } : {}) });
  if (!result.ok) {
    for (const e of result.errors) err(e);
    return 1;
  }
  const s = result.levels.general;
  out(`readiness: ${s ? `level ${s.level}, ${s.rate} of criteria pass` : 'no scored criteria'}`);
  out(`report: ${result.reportId}`);
  out(`html: ${result.paths.html}`);
  for (const w of result.warnings) err(`warning: ${w}`);
  return 0;
}

/**
 * Re-render a finished report. The output directory must not exist yet: the
 * command creates it (and any missing parent), so it never overwrites a file,
 * least of all the report it reads. Both files are built under a temporary
 * name beside it and renamed into place together.
 */
function render(args, { out, err, fs }) {
  const [, jsonPath] = args;
  const outDir = option(args, '--out');
  if (!jsonPath || !outDir) return usage(err);
  const clean = redactText();
  [out, err] = [out, err].map((write) => (line) => write(clean(line)));
  if (fs.existsSync(outDir)) {
    err(`${outDir} already exists; render writes into a new directory only, so choose one that does not exist yet`);
    return 1;
  }
  const finished = readJson(jsonPath, err, fs);
  if (finished === null) return 1;
  const table = bundledTable(err);
  if (!table) return 1;
  let files;
  try {
    files = { [REPORT_FILES.md]: renderMarkdown(finished, { table }), [REPORT_FILES.html]: renderHtml(finished, { table }) };
  } catch (e) {
    for (const line of e.message.split('\n')) err(line.replace(/^- /, ''));
    return 1;
  }
  // `--out` as given, not resolved, so that an error names only the path the developer typed.
  const target = join(dirname(outDir), basename(outDir));
  let tmp = null;
  try {
    fs.mkdirSync(dirname(target), { recursive: true });
    tmp = fs.mkdtempSync(join(dirname(target), `.${basename(target)}.tmp-`));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(join(tmp, name), text);
    fs.renameSync(tmp, target);
    tmp = null;
  } catch (e) {
    err(`writing the rendering failed: ${e.message}`);
    return 1;
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
  // The paths as given: render is not told the checkout, so it adds no absolute path the developer did not type.
  out(`markdown: ${join(outDir, REPORT_FILES.md)}`);
  out(`html: ${join(outDir, REPORT_FILES.html)}`);
  return 0;
}

/** `criteria`'s options: each of --table and --changelog at most once, with a value; null on a usage error. */
function criteriaArgs(rest) {
  const given = {};
  for (let i = 0; i < rest.length; i += 2) {
    const [name, value] = [rest[i], rest[i + 1]];
    if (!['--table', '--changelog'].includes(name) || !value || value.startsWith('--') || name.slice(2) in given) return null;
    given[name.slice(2)] = value;
  }
  return given;
}

const loadError = (what, e) => `cannot load ${what}: ${e instanceof SyntaxError ? 'it is not valid JSON' : e.message}`;

/**
 * Print the criteria table and changelog as Markdown: the bundled ones, or ones
 * given by path. A table given without a changelog is printed without one, so
 * the bundled changelog is never shown beside another table. Writes no file.
 */
function criteria(args, { out, err, fs }) {
  const given = criteriaArgs(args.slice(1));
  if (!given) return usage(err);
  let table;
  let changelog = null;
  try {
    table = given.table ? loadTable(given.table) : loadTable();
  } catch (e) {
    err(loadError(given.table ?? "the skill's criteria table", e));
    return 1;
  }
  const changelogPath = given.changelog ?? (given.table ? null : CHANGELOG_PATH);
  if (changelogPath) {
    try {
      changelog = checkChangelog(JSON.parse(fs.readFileSync(changelogPath, 'utf8')));
    } catch (e) {
      err(loadError(given.changelog ?? "the skill's criteria changelog", e));
      return 1;
    }
  }
  out(renderCriteria(table, changelog).replace(/\n$/, ''));
  return 0;
}

/**
 * Write the record at RECORD_PATH in the checkout, replacing an earlier one.
 * Neither the folder nor the file may be a link: a repository can commit one
 * pointing anywhere. Written beside the target and renamed into place.
 */
function writeRecord(repo, record, fs) {
  const dir = join(repo, dirname(RECORD_PATH));
  const target = join(repo, RECORD_PATH);
  const kind = (path) => { try { return fs.lstatSync(path); } catch { return null; } };
  const d = kind(dir);
  if (d && !d.isDirectory()) throw new Error(`${dirname(RECORD_PATH)} is not a folder (it may be a link), so the record is not written`);
  if (!d) fs.mkdirSync(dir);
  const f = kind(target);
  if (f && !f.isFile()) throw new Error(`${RECORD_PATH} is not a regular file (it may be a link), so the record is not written`);
  const tmp = join(dir, `.minimum.json.tmp-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, target);
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
  }
}

/**
 * The minimum run's last step: check a filled minimum draft, read the tracked
 * exceptions file, print the result block and write the record. Prints the
 * errors and writes nothing when the draft or the exceptions file is invalid.
 */
function minimum(args, { out, err, now, fs }) {
  const [, draftPath] = args;
  const repo = option(args, '--repo');
  if (!draftPath || draftPath.startsWith('--') || !repo) return usage(err);
  const raw = [out, err];
  const printers = (checkout) => {
    const clean = redactText({ checkout });
    return raw.map((write) => (line) => write(clean(line)));
  };
  [out, err] = printers(withRealpath(resolve(repo)));
  const tree = readTree(repo, err);
  if (!tree) return 1;
  [out, err] = printers(tree.localPaths);
  const draft = readJson(draftPath, err, fs);
  if (draft === null) return 1;
  const table = bundledTable(err);
  if (!table) return 1;
  let errors;
  try {
    errors = minimumErrors(draft, { table, tree });
  } catch (e) {
    errors = [e.message];
  }
  // Only the committed exceptions count: a person on the team commits each one. A copy that is only
  // staged, or edited and not committed, is not read.
  let committed;
  try {
    committed = readCommitted(repo, EXCEPTIONS_PATH);
  } catch (e) {
    committed = { error: String(e.stderr || e.message).trim().split('\n')[0] };
  }
  if (committed?.error) errors.push(`${EXCEPTIONS_PATH} cannot be read from the commit: ${committed.error}`);
  const parsed = parseExceptions(committed?.text ?? null, table.minimum.criteria);
  errors.push(...parsed.errors);
  const local = tree.files.includes(EXCEPTIONS_PATH) ? tree.read(EXCEPTIONS_PATH) : null;
  const uncommitted = (committed?.text ?? null) === null ? fs.existsSync(join(repo, EXCEPTIONS_PATH)) : local !== committed.text;
  if (errors.length) {
    for (const e of errors) err(e);
    return 1;
  }
  const outcome = minimumResult(draft, { table, exceptions: parsed.exceptions });
  const date = (now ? now() : new Date()).toISOString().slice(0, 10);
  const record = minimumRecord(outcome, { date, revision: tree.revision, table, skill: skillInfo(), exceptions: parsed.exceptions });
  try {
    writeRecord(repo, record, fs);
  } catch (e) {
    err(e.message);
    return 1;
  }
  for (const line of minimumLines(outcome, { table })) out(line);
  out(`record: ${RECORD_PATH}`);
  if (uncommitted) err(`warning: ${EXCEPTIONS_PATH} has changes that are not committed, so only the committed copy was read; commit it to have its exceptions count`);
  if (tree.revision?.clean === false) err('warning: the checkout has uncommitted changes to tracked files, so the record describes them and not the commit alone');
  return 0;
}

function usage(err) {
  err(USAGE);
  return 2;
}

/** Runs a command; returns the exit code. `out` and `err` are line writers. */
export function main(args, { out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`), now, newId, fs = nodeFs } = {}) {
  const io = { out, err, now, newId, fs };
  if (args[0] === 'draft') return draft(args, io);
  if (args[0] === 'report') return report(args, io);
  if (args[0] === 'render') return render(args, io);
  if (args[0] === 'criteria') return criteria(args, io);
  if (args[0] === 'minimum') return minimum(args, io);
  return usage(err);
}
