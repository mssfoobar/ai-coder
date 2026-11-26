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
const scanArgs = (dir, report) => ['scan', dir, '--no-llm', '--format', 'json', '--output', report, '--fail-on-incomplete'];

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
// `accepted` is the skill's reviewed accepted hits, from its home pack.
export function scanSkill(dir, { command = SCANNER.tool, env = process.env, workDir, accepted = [] }) {
  const clean = scannerEnv(env);
  checkVersion(command, clean);
  const scratch = mkdtempSync(join(workDir, 'scan-'));
  const reportFile = join(scratch, 'report.json');
  const args = scanArgs(dir, reportFile);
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
  return { tool: SCANNER.tool, version: SCANNER.version, result: 'pass', seconds, report, accepted: acceptedCount.entries, acceptedHits: acceptedCount.hits };
}
