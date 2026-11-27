// The scanner adapter: one skill folder in, { tool, version, result, report } out.
// The one scanner is NVIDIA SkillSpector, static analysis only. Any outcome but a
// clean pass throws, so a bundle cannot be built past it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAME } from './name.mjs';

export const SCANNER = {
  tool: 'skillspector',
  version: '2.13.7',
  install: 'uv tool install --python 3.13 skillspector==2.13.7 (or, in a Python 3.12/3.13 virtual environment: pip install skillspector==2.13.7)',
};

// Static rules only. `--no-llm` turns the AI pass off. Nothing that reaches out
// (transitive references, dependency downloads) and no baseline the skill ships.
// SkillSpector's own policy decides the failing level: exit 1 when the risk score
// is above 50 or the analysis is incomplete, exit 2 when it cannot finish.
// With no reviewed partial files, the scanner itself fails a skill it could not
// read in full. With them, aikit checks the report instead (checkPartial).
const scanArgs = (dir, report, partial) => ['scan', dir, '--no-llm', '--format', 'json', '--output', report, ...(partial.length ? [] : ['--fail-on-incomplete'])];

// The scanner calls an analysis complete when its only exceptions are missing
// references (a file the skill writes, or another skill's). Every other
// exception names a file and a reason code, and each must be one a person
// reviewed. Each entry must name a real exception, and every analyzer the
// scanner reports as degraded must be listed on a named file's exception: a
// limitation no named exception lists is not a partly read file. An image's
// exception lists every pattern analyzer, so naming one image explains them all.
// Most entries today are static_parse_limit, the known scanner issue
// NVIDIA/SkillSpector#1165; a re-scan on 2.14.0 should remove most of them.
const CAVEAT = 'reference_missing';
const DEGRADED = /^Analyzer (\S+) status: degraded\.$/;
const KNOWN_STATUS = ['partial', 'complete', 'complete_with_caveats'];
function checkPartial(partial, report) {
  // Fail closed: only the statuses and exception shapes the scanner documents.
  const c = report.analysis_completeness;
  if (!c || c.execution_successful !== true || !KNOWN_STATUS.includes(c.status) || !Array.isArray(c.ledger_exceptions)) {
    throw new Error(`the scanner could not finish its analysis (status ${c?.status ?? 'missing'}); a partial-file entry cannot cover that`);
  }
  // An exception with a scope describes the scanner's own inputs (its rule set),
  // not a file in the skill.
  const severe = c.ledger_exceptions.filter((e) => e?.fatal !== false || e?.outcome !== 'partial' || e?.scope);
  if (severe.length) throw new Error(`the scanner reports exceptions a partial-file entry cannot cover: ${severe.map((e) => `${e?.reason_code} in ${e?.path ?? '(no file)'} (${e?.fatal ? 'fatal' : e?.scope ? `scope ${e.scope}` : e?.outcome})`).join('; ')}`);
  const exceptions = c.ledger_exceptions.filter((e) => e.reason_code !== CAVEAT);
  const names = (e) => partial.some((p) => p.file === e.path && p.code === e.reason_code);
  const uncovered = exceptions.filter((e) => !names(e));
  if (uncovered.length) throw new Error(`the scanner could not fully analyse these files, and no reviewed partial entry names them: ${uncovered.map((e) => `${e.reason_code} in ${e.path ?? '(no file)'}`).join('; ')}`);
  const stale = partial.filter((p) => !exceptions.some((e) => e.path === p.file && e.reason_code === p.code));
  if (stale.length) throw new Error(`partial entries that name no exception the scanner reported, remove or correct them: ${stale.map((p) => `${p.code} in ${p.file}`).join('; ')}`);
  const explained = new Set(exceptions.flatMap((e) => e.analyzers ?? []));
  const unexplained = (c.limitations ?? []).filter((l) => !explained.has(DEGRADED.exec(l)?.[1]));
  if (unexplained.length) throw new Error(`the scanner reports limitations no partial file explains: ${unexplained.join('; ')}`);
  // The scanner also counts the files it read in part or not at all; every one
  // must be among the named files.
  const files = new Set(exceptions.map((e) => e.path)).size;
  const counted = (c.partially_inspected_files ?? 0) + (c.entirely_uninspected_files ?? 0);
  if (!Number.isInteger(counted) || counted > files) throw new Error(`the scanner counts ${counted} files it could not fully read, more than the ${files} named; a file without its own exception cannot be reviewed`);
  return { files, status: c.status };
}

// A skill's accepted hits, as the scanner's own baseline (format 2): each entry
// becomes one rule on its rule id, its exact file and, when given, text the hit
// must contain. Matching hits are dropped before scoring. The file is written in
// the bundler's work folder, never in the skill, and each reason starts with the
// entry's index, so the report says which entry matched which hit.
const TAG = `${NAME}-accepted-`;
const globText = (text) => text.replace(/[*?[]/g, (c) => `[${c}]`);
export function baselineFor(accepted) {
  return {
    version: 2,
    rules: accepted.map((a, i) => ({ id: a.rule, path: globText(a.file), ...(a.message ? { message: `*${globText(a.message)}*` } : {}), reason: `${TAG}${i}: ${a.reason}` })),
  };
}

// Each accepted entry must have matched at least one hit: an entry that matches
// nothing is stale or wrong, and would hide a later hit nobody reviewed.
function checkAcceptedMatched(accepted, report) {
  const matched = new Set();
  for (const f of report.suppressed ?? []) {
    const m = new RegExp(`^${TAG}(\\d+):`).exec(f.suppression_reason ?? '');
    if (m) matched.add(Number(m[1]));
  }
  const stale = accepted.filter((_, i) => !matched.has(i));
  if (stale.length) {
    throw new Error(`accepted hits that match no hit the scanner found, remove or correct them: ${stale.map((a) => `${a.rule} in ${a.file}${a.message ? ` ("${a.message}")` : ''}`).join('; ')}`);
  }
  return { entries: matched.size, hits: report.suppressed?.length ?? 0 };
}

// Variables that could let the scanner reach a model provider or another service,
// or that carry a credential the bundler holds (such as git's auth header).
const DROPPED = [
  /_API_KEY$/, /_TOKEN$/, /SECRET/, /PASSWORD/, /^GIT_CONFIG_(COUNT|KEY_|VALUE_|PARAMETERS)/, /^GIT_ASKPASS$/, /^SSH_AUTH_SOCK$/, /^ANTHROPIC_/, /^OPENAI_/, /^GEMINI_/, /^GOOGLE_API/, /^GOOGLE_CLOUD_/,
  /^GOOGLE_APPLICATION_CREDENTIALS$/, /^AZURE_OPENAI_/, /^AWS_/, /^NVIDIA_/, /^MINIMAX_/, /^SKILLSPECTOR_/,
];

export function scannerEnv(parent) {
  return Object.fromEntries(Object.entries(parent).filter(([key]) => !DROPPED.some((re) => re.test(key))));
}

function run(command, args, env) {
  return spawnSync(command, args, { env, encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
}

function checkVersion(command, env) {
  const v = run(command, ['--version'], env);
  if (v.error?.code === 'ENOENT' || v.error?.code === 'EACCES') {
    throw new Error(`the scanner (${command}) is not installed. Install the pinned version: ${SCANNER.install}`);
  }
  if (v.error) throw new Error(`the scanner (${command}) could not run: ${v.error.message}`);
  const found = /v?(\d+\.\d+\.\d+)/.exec(v.stdout)?.[1];
  if (found !== SCANNER.version) {
    throw new Error(`the scanner (${command}) is version ${found ?? 'unknown'}; this bundler needs ${SCANNER.version}. Install it: ${SCANNER.install}`);
  }
}

// `command` defaults to `skillspector` on PATH. `workDir` holds the report.
// `accepted` is the skill's reviewed accepted hits, and `partial` its reviewed
// partly read files, both from its home pack.
export function scanSkill(dir, { command = SCANNER.tool, env = process.env, workDir, accepted = [], partial = [] }) {
  const clean = scannerEnv(env);
  checkVersion(command, clean);
  const scratch = mkdtempSync(join(workDir, 'scan-'));
  const reportFile = join(scratch, 'report.json');
  const args = scanArgs(dir, reportFile, partial);
  if (accepted.length) {
    const baseline = join(scratch, 'accepted.json');
    writeFileSync(baseline, JSON.stringify(baselineFor(accepted)));
    args.push('--baseline', baseline, '--show-suppressed');
  }
  const started = Date.now();
  const r = run(command, args, clean);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  if (r.error) throw new Error(`the scanner could not run: ${r.error.message}`);
  let report;
  try {
    report = JSON.parse(readFileSync(reportFile, 'utf8'));
  } catch {
    report = null;
  }
  const acceptedCount = report && accepted.length ? checkAcceptedMatched(accepted, report) : { entries: 0, hits: 0 };
  if (r.status === 1 && report) {
    const score = report.risk_assessment?.score;
    throw new Error(`failed the scan: score ${score}, ${report.risk_assessment?.recommendation}, ${report.issues?.length ?? 0} findings`);
  }
  if (r.status !== 0) {
    throw new Error(`the scanner crashed (exit ${r.status ?? r.signal}): ${(r.stderr || r.stdout).trim().slice(-500)}`);
  }
  if (!report || report.execution_successful === false) throw new Error('the scanner exited cleanly but left no readable report');
  const analysis = partial.length ? checkPartial(partial, report) : { files: 0, status: report.analysis_completeness?.status };
  return { tool: SCANNER.tool, version: SCANNER.version, result: 'pass', seconds, report, accepted: acceptedCount.entries, acceptedHits: acceptedCount.hits, partialFiles: analysis.files, analysis: analysis.status };
}
