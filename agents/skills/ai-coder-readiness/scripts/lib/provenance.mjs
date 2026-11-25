// Where a finished report came from: its own identifier, the skill and table
// that produced it, and the run that drove it. Set by finishReport, checked by
// validation, and shown by both renderings, so a report always says which
// report it is and what made it.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tableSha256 } from './table.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKILL_PATH = join(HERE, '..', '..', 'SKILL.md');

/** How a report was finished: through the command, or by calling finishReport. */
export const GENERATORS = Object.freeze(['readiness.mjs report', 'finishReport']);
/** The run metadata a report may carry, each an optional string. */
export const RUN_KEYS = Object.freeze(['harness', 'model']);
/** A report identifier: a UUID, as crypto.randomUUID writes it. */
export const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The skill's name and `metadata.version` from SKILL.md's frontmatter. A plain
 * line parse (the skill has no YAML dependency); throws when either is missing.
 */
export function parseSkillInfo(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text ?? ''));
  if (!fm) throw new Error('SKILL.md has no frontmatter');
  const lines = fm[1].split(/\r?\n/);
  const name = lines.map((l) => /^name:\s*(\S+)\s*$/.exec(l)).find(Boolean)?.[1];
  const meta = lines.findIndex((l) => /^metadata:\s*$/.test(l));
  let version;
  for (let i = meta + 1; meta >= 0 && i < lines.length && /^\s+\S/.test(lines[i]); i += 1) {
    const m = /^\s+version:\s*["']?([^"'\s]+)["']?\s*$/.exec(lines[i]);
    if (m) version = m[1];
  }
  if (!name) throw new Error('SKILL.md frontmatter has no name');
  if (!version) throw new Error('SKILL.md frontmatter has no metadata.version');
  return { name, version };
}

let skill = null;
/** The installed skill's name and version, read once. */
export function skillInfo() {
  skill ??= Object.freeze(parseSkillInfo(readFileSync(SKILL_PATH, 'utf8')));
  return skill;
}

/** The provenance block finishReport records. */
export function provenanceFor({ table, generator, run }) {
  const { name, version } = skillInfo();
  return { skill: { name, version }, table: { sha256: tableSha256(table) }, generator, run };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Errors in a draft's `run`: only the run keys, each a string. */
export function runErrors(run) {
  if (run === undefined || run === null) return [];
  if (!isObj(run)) return ['run must be an object with optional harness and model strings'];
  const errors = [];
  for (const [k, v] of Object.entries(run)) {
    if (!RUN_KEYS.includes(k)) errors.push(`run may carry only ${RUN_KEYS.join(' and ')}; another key is not recorded`);
    else if (typeof v !== 'string') errors.push(`run.${k} must be a string`);
  }
  return errors;
}

/** Errors in a finished report's identity and provenance, judged against the table it is validated or rendered with. */
export function provenanceErrors(report, table) {
  const errors = [];
  if (typeof report.reportId !== 'string' || !REPORT_ID.test(report.reportId)) errors.push('reportId must be a UUID (finishReport sets it)');
  const p = report.provenance;
  if (!isObj(p)) return [...errors, 'provenance must record the skill, the table, the generator and the run (finishReport sets it)'];
  if (!isObj(p.skill) || typeof p.skill.name !== 'string' || typeof p.skill.version !== 'string' || !p.skill.name || !p.skill.version) errors.push('provenance.skill must name the skill and its version');
  if (!isObj(p.table) || typeof p.table.sha256 !== 'string') errors.push('provenance.table.sha256 must record the criteria table\'s hash');
  else if (p.table.sha256 !== tableSha256(table)) errors.push(`provenance.table.sha256 differs from the criteria table's ${tableSha256(table)}`);
  if (!GENERATORS.includes(p.generator)) errors.push(`provenance.generator must be one of ${GENERATORS.map((g) => JSON.stringify(g)).join(', ')}`);
  if (!isObj(p.run)) errors.push('provenance.run must be an object (empty when nothing was recorded)');
  else errors.push(...runErrors(p.run).map((e) => `provenance.${e}`));
  if ('run' in report) errors.push('run belongs in provenance.run in a finished report');
  return errors;
}
