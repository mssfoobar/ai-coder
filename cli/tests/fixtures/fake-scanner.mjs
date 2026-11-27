#!/usr/bin/env node
// Stands in for SkillSpector in tests. FAKE_SCANNER_MODE picks the outcome:
// clean, finding, crash, tamper (writes into the skill folder), noreport,
// incomplete (SKILL.md read only in part), limitation (a degraded analyzer no
// file explains), fatal (the analysis failed); a file named LIMITATION or FATAL
// in the skill does the same for that skill alone. A file named PARTIAL-<code>
// at the top of the skill is read only in part, with that reason code.
// FAKE_SCANNER_LOG, when set, receives the argv and environment it was given.
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (process.env.FAKE_SCANNER_LOG) {
  appendFileSync(process.env.FAKE_SCANNER_LOG, `${JSON.stringify({ args, env: process.env })}\n`);
}
if (args[0] === '--version') {
  console.log(`SkillSpector v${process.env.FAKE_SCANNER_VERSION ?? '2.13.7'}`);
  process.exit(0);
}
const mode = process.env.FAKE_SCANNER_MODE ?? 'clean';
const dir = args[1];
const out = args[args.indexOf('--output') + 1];
// --baseline: drop matching hits before scoring, as SkillSpector does (rule id,
// path and message, each a case-insensitive glob), listing them as suppressed.
const glob = (pattern) => new RegExp(`^${pattern.replace(/\[(.)\]|([*?])|([^*?[])/g, (_, lit, wild, ch) => (lit ? lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : wild === '*' ? '.*' : wild === '?' ? '.' : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')))}$`, 'is');
const rules = args.includes('--baseline') ? JSON.parse(readFileSync(args[args.indexOf('--baseline') + 1], 'utf8')).rules : [];
const ruleFor = (i) => rules.find((r) => (!r.id || glob(r.id).test(i.id)) && (!r.path || glob(r.path).test(i.location.file)) && (!r.message || glob(r.message).test(i.finding)));
// The analysis: exceptions as SkillSpector reports them, a missing reference
// always among them (it never makes an analysis partial on its own).
const partialFiles = existsSync(dir ?? '') ? readdirSync(dir).filter((f) => f.startsWith('PARTIAL-')) : [];
const has = (name) => existsSync(join(dir ?? '', name));
const limited = mode === 'limitation' || has('LIMITATION');
const failed = mode === 'fatal' || has('FATAL');
// SEVERE: a partly read file whose exception is fatal; ODD-STATUS: a status the
// scanner does not document.
const severe = has('SEVERE');
// SKIPPED: a non-fatal exception that is not partial; SCOPED: an exception
// about the rule set; EXEC-FAILED: execution_successful false with status
// partial; UNCOUNTED: one more partly read file counted than named.
const exceptions = [
  { outcome: 'partial', reason_code: 'reference_missing', path: 'SKILL.md', fatal: false },
  ...partialFiles.map((f) => ({ outcome: 'partial', reason_code: f.slice('PARTIAL-'.length), path: f, fatal: false, analyzers: ['static_patterns_tool_misuse'] })),
  ...(has('SKIPPED') ? [{ outcome: 'skipped', reason_code: 'static_parse_limit', path: 'SKIPPED', fatal: false, analyzers: ['static_patterns_tool_misuse'] }] : []),
  ...(has('SCOPED') ? [{ outcome: 'partial', reason_code: 'static_parse_limit', path: 'SCOPED', fatal: false, scope: 'rules', analyzers: ['static_patterns_tool_misuse'] }] : []),
  ...(severe ? [{ outcome: 'failed', reason_code: 'static_parse_limit', path: 'SEVERE', fatal: true, analyzers: ['static_patterns_tool_misuse'] }] : []),
  ...(mode === 'incomplete' ? [{ outcome: 'partial', reason_code: 'static_parse_limit', path: 'SKILL.md', fatal: false, analyzers: ['static_patterns_tool_misuse'] }] : []),
];
const limitations = [
  ...(exceptions.length > 1 ? ['Analyzer static_patterns_tool_misuse status: degraded.'] : []),
  ...(limited ? ['Analyzer static_patterns_prompt_injection status: degraded.'] : []),
];
const status = has('ODD-STATUS') ? 'mystery' : failed ? 'failed' : exceptions.length > 1 || limitations.length ? 'partial' : 'complete_with_caveats';
const incomplete = status !== 'complete_with_caveats';
const report = (score, all) => writeFileSync(out, JSON.stringify({
  skill: { path: dir },
  risk_assessment: { score, severity: score > 50 ? 'HIGH' : 'LOW', recommendation: score > 50 ? 'DO NOT INSTALL' : 'SAFE' },
  issues: all.filter((i) => !ruleFor(i)),
  suppressed_count: all.filter(ruleFor).length,
  suppressed: all.filter(ruleFor).map((i) => ({ ...i, suppressed: true, suppression_reason: ruleFor(i).reason })),
  metadata: { skillspector_version: '2.13.7', llm_requested: false },
  execution_successful: true,
  analysis_completeness: {
    status, is_complete: !incomplete, execution_successful: !failed && !has('EXEC-FAILED'), ledger_exceptions: exceptions, limitations,
    partially_inspected_files: new Set(exceptions.filter((e) => e.reason_code !== 'reference_missing').map((e) => e.path)).size + (has('UNCOUNTED') ? 1 : 0),
    entirely_uninspected_files: 0,
  },
}));
// Exit 1 above score 50, or for an incomplete analysis under --fail-on-incomplete.
const exit = (score) => process.exit(score > 50 || (incomplete && args.includes('--fail-on-incomplete')) ? 1 : 0);
// A skill whose folder holds a file named FLAG-ME is a finding in every mode but crash.
const flagged = mode === 'finding' || existsSync(join(dir, 'FLAG-ME'));
if (mode === 'crash') {
  console.error('Traceback: something broke');
  process.exit(2);
}
if (mode === 'noreport') process.exit(0);
if (mode === 'tamper') writeFileSync(join(dir, 'added-by-scanner.txt'), 'x');
if (flagged) {
  // FLAG-ME holding a number n gives n hits, on lines 1 to n.
  const n = Number(existsSync(join(dir, 'FLAG-ME')) ? readFileSync(join(dir, 'FLAG-ME'), 'utf8') : 1) || 1;
  const hits = Array.from({ length: n }, (_, k) => ({ id: 'E2', severity: 'HIGH', finding: 'env harvesting', location: { file: 'FLAG-ME', start_line: k + 1 } }));
  const left = hits.filter((i) => !ruleFor(i));
  report(left.length ? 75 : 0, hits);
  exit(left.length ? 75 : 0);
}
report(0, []);
exit(0);
