#!/usr/bin/env node
// Stands in for SkillSpector in tests. FAKE_SCANNER_MODE picks the outcome:
// clean, finding, crash, tamper (writes into the skill folder), noreport,
// incomplete (a full report, exit 1, as for a partly read file).
// FAKE_SCANNER_LOG, when set, receives the argv and environment it was given.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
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
const report = (score, all) => writeFileSync(out, JSON.stringify({
  skill: { path: dir },
  risk_assessment: { score, severity: score > 50 ? 'HIGH' : 'LOW', recommendation: score > 50 ? 'DO NOT INSTALL' : 'SAFE' },
  issues: all.filter((i) => !ruleFor(i)),
  suppressed_count: all.filter(ruleFor).length,
  suppressed: all.filter(ruleFor).map((i) => ({ ...i, suppressed: true, suppression_reason: ruleFor(i).reason })),
  metadata: { skillspector_version: '2.13.7', llm_requested: false },
  execution_successful: true,
}));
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
  process.exit(left.length || mode === 'incomplete' ? 1 : 0);
}
report(0, []);
process.exit(0);
