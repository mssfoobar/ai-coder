#!/usr/bin/env node
// Stands in for SkillSpector in tests. FAKE_SCANNER_MODE picks the outcome:
// clean, finding, crash, tamper (writes into the skill folder), noreport.
// FAKE_SCANNER_LOG, when set, receives the argv and environment it was given.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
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
const report = (score, issues) => writeFileSync(out, JSON.stringify({
  skill: { path: dir },
  risk_assessment: { score, severity: score > 50 ? 'HIGH' : 'LOW', recommendation: score > 50 ? 'DO NOT INSTALL' : 'SAFE' },
  issues,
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
  report(75, [{ id: 'E2', severity: 'HIGH', finding: 'env harvesting' }]);
  process.exit(1);
}
report(0, []);
process.exit(0);
