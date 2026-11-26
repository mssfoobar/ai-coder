// What a renderer checks before it renders. Rendering does not re-run
// validation: that needs the assessed checkout, and finishReport ran it once
// before the report was written. A renderer only makes sure it holds a finished
// report of this schema major, finished against the very table it was given, so
// a report is never rendered against another table's text. An error names the
// field, never the value the report holds there.
import { SCHEMA_VERSION } from './report.mjs';
import { tableSha256 } from './table.mjs';
import { shapeErrors } from './validate.mjs';

const major = (version) => String(version ?? '').split('.')[0];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A rate as the renderers read it: `{display, num, den}`. */
function rateErrors(rate, at) {
  if (!isObj(rate)) return [`${at} must be an object`];
  const errors = [];
  if (typeof rate.display !== 'string') errors.push(`${at}.display must be a string`);
  for (const k of ['num', 'den']) if (!isNum(rate[k])) errors.push(`${at}.${k} must be a number`);
  return errors;
}

/** Every part of one axis's score a renderer dereferences; a null score is an axis not assessed. */
function axisErrors(score, at) {
  if (score === null || score === undefined) return [];
  if (!isObj(score)) return [`${at} must be an object or null`];
  const errors = [];
  if (!Number.isInteger(score.level)) errors.push(`${at}.level must be an integer`);
  errors.push(...rateErrors(score.rate, `${at}.rate`));
  for (const k of ['pass', 'fail']) if (!isNum(score[k])) errors.push(`${at}.${k} must be a number`);
  for (const k of ['criteria', 'categories', 'tags']) if (!isObj(score[k])) errors.push(`${at}.${k} must be an object`);
  // A criterion's score is named by its position: its key is the report's, not the table's.
  if (isObj(score.criteria)) Object.values(score.criteria).forEach((s, i) => errors.push(...criterionScoreErrors(s, `${at}.criteria entry ${i + 1}`)));
  for (const k of ['skips', 'couldNotCheck']) {
    if (!Array.isArray(score[k])) errors.push(`${at}.${k} must be a list`);
    else score[k].forEach((e, i) => { if (!isObj(e)) errors.push(`${at}.${k}[${i}] must be an object`); });
  }
  errors.push(...partsErrors(score.parts, `${at}.parts`));
  return errors;
}

/** One criterion's score as the renderers read it: `{passed, counted}`. */
function criterionScoreErrors(s, at) {
  if (!isObj(s)) return [`${at} must be an object`];
  return ['passed', 'counted'].filter((k) => !isNum(s[k])).map((k) => `${at}.${k} must be a number`);
}

/** Each observation's evidence, which the Markdown lists. */
function observationErrors(observations) {
  if (!Array.isArray(observations)) return [];
  return observations.flatMap((o, i) => (isObj(o) && !Array.isArray(o.evidence) ? [`observations[${i}].evidence must be a list`] : []));
}

/** Each SKIP verdict's skip, whose kind the Markdown reads. */
function skipErrors(verdicts) {
  if (!Array.isArray(verdicts)) return [];
  return verdicts.flatMap((v, i) => (isObj(v) && v.result === 'SKIP' && !(isObj(v.skip) && typeof v.skip.kind === 'string') ? [`verdicts[${i}].skip must be an object with a string kind for a SKIP verdict`] : []));
}

/** The repository and application parts of the general score, when present. */
function partsErrors(parts, at) {
  if (parts === undefined || parts === null) return [];
  if (!isObj(parts)) return [`${at} must be an object`];
  return ['repo', 'app'].flatMap((k) => {
    if (!isObj(parts[k])) return [`${at}.${k} must be an object`];
    // A part with no scored criterion has a null rate.
    return parts[k].rate === null ? [] : rateErrors(parts[k].rate, `${at}.${k}.rate`);
  });
}

/** Why `report` cannot be rendered with `table`; empty when it can. */
export function renderErrors(report, table) {
  if (!isObj(report)) return ['the report is not a JSON object'];
  const errors = [];
  if (major(report.schemaVersion) !== major(SCHEMA_VERSION)) errors.push(`schemaVersion is not ${major(SCHEMA_VERSION)}.x, which this helper renders`);
  if (typeof report.reportId !== 'string' || !report.reportId) errors.push('the report has no reportId, so it is not a finished report: finish the draft with the report command');
  if (!isObj(report.scores)) errors.push('the report has no scores, so it is not a finished report');
  else errors.push(...axisErrors(report.scores.general, 'scores.general'));
  if (!isObj(report.revision)) errors.push('the report records no revision');
  errors.push(...observationErrors(report.observations));
  errors.push(...skipErrors(report.verdicts));
  const stated = report.provenance?.table?.sha256;
  const actual = tableSha256(table);
  if (stated !== actual) {
    errors.push(`the report was finished against another criteria table than this one (${table.tableVersion}, sha256 ${actual}): render it with the skill release that finished it`);
  }
  if (errors.length) return errors;
  return shapeErrors(report);
}

/** Throws, naming every problem, unless `report` can be rendered with `table`. */
export function assertRenderable(report, table) {
  const errors = renderErrors(report, table);
  if (errors.length) throw new Error(`Cannot render this report:\n- ${errors.join('\n- ')}`);
}
