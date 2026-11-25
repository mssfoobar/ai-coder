// The published JSON Schema of a finished report, references/report.schema.json,
// and a minimal checker for exactly the keywords it uses, so the skill stays
// dependency-free. finishReport checks every report against it before writing,
// so a report the helper certifies as finished always conforms to what it
// publishes. A test refuses any keyword the checker does not implement, so the
// checker cannot silently ignore part of the schema.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = join(HERE, '..', '..', 'references', 'report.schema.json');
let schema = null;
/** The published schema, read on first use, so a copy of the scripts without it fails only when it checks a report. */
export function loadSchema() {
  schema ??= Object.freeze(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')));
  return schema;
}
export const SCHEMA_KEYWORDS = Object.freeze(['$schema', '$id', 'title', 'description', '$defs', '$ref', 'type', 'const', 'enum', 'required', 'properties', 'additionalProperties', 'items', 'minItems', 'minLength', 'pattern', 'minimum', 'maximum', 'anyOf']);

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeMatches = (want, v) => want === typeOf(v) || (want === 'number' && typeof v === 'number');

function checkString(schema, value, fail) {
  if (schema.minLength !== undefined && value.length < schema.minLength) fail(`shorter than ${schema.minLength}`);
  // The pattern comes from the skill's own report.schema.json, never from report data.
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) fail(`does not match ${schema.pattern}`);
}

function checkNumber(schema, value, fail) {
  if (schema.minimum !== undefined && value < schema.minimum) fail(`below ${schema.minimum}`);
  if (schema.maximum !== undefined && value > schema.maximum) fail(`above ${schema.maximum}`);
}

function checkArray(ctx, schema, value, fail, at) {
  if (schema.minItems !== undefined && value.length < schema.minItems) fail(`fewer than ${schema.minItems} items`);
  return schema.items ? value.flatMap((v, i) => check(ctx, schema.items, v, `${at}/${i}`)) : [];
}

function checkObject(ctx, schema, value, fail, at) {
  for (const k of schema.required ?? []) if (!(k in value)) fail(`missing ${k}`);
  const errors = [];
  for (const [k, v] of Object.entries(value)) {
    if (schema.properties && Object.hasOwn(schema.properties, k)) errors.push(...check(ctx, schema.properties[k], v, `${at}/${k}`));
    else if (schema.additionalProperties === false) fail(`unexpected property ${k}`);
    else if (typeof schema.additionalProperties === 'object') errors.push(...check(ctx, schema.additionalProperties, v, `${at}/${k}`));
  }
  return errors;
}

/** const, enum, type and anyOf; false when the type is wrong, so nothing type-specific applies. */
function checkValue(ctx, schema, value, fail, at) {
  if ('const' in schema && value !== schema.const) fail(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${JSON.stringify(schema.enum)}`);
  if (schema.type && ![schema.type].flat().some((t) => typeMatches(t, value))) {
    fail(`must be ${[schema.type].flat().join(' or ')}`);
    return false;
  }
  if (schema.anyOf && !schema.anyOf.some((s) => check(ctx, s, value, at).length === 0)) fail('matches none of anyOf');
  return true;
}

/** Errors for `value` against `schema`, each with its JSON pointer. */
function check(ctx, schema, value, at = '') {
  if (schema.$ref) return check(ctx, ctx.resolve(schema.$ref), value, at);
  const errors = [];
  const fail = (message) => errors.push(`${at || '/'}: ${message}`);
  if (!checkValue(ctx, schema, value, fail, at)) return errors;
  const kind = typeOf(value);
  if (kind === 'string') checkString(schema, value, fail);
  else if (kind === 'integer' || kind === 'number') checkNumber(schema, value, fail);
  else if (kind === 'array') errors.push(...checkArray(ctx, schema, value, fail, at));
  else if (kind === 'object') errors.push(...checkObject(ctx, schema, value, fail, at));
  return errors;
}

/** Every error of `value` against `schema` (the published report schema by default), each as "<JSON pointer>: <message>". */
export function schemaErrors(value, against = loadSchema()) {
  const resolve = (ref) => ref.replace(/^#\//, '').split('/').reduce((node, key) => node[key], against);
  return check({ resolve }, against, value);
}

/** Every keyword `schema` uses, wherever it appears. */
export function keywordsOf(schema, out = new Set()) {
  if (Array.isArray(schema)) {
    for (const s of schema) keywordsOf(s, out);
    return out;
  }
  if (schema === null || typeof schema !== 'object') return out;
  for (const [k, v] of Object.entries(schema)) {
    out.add(k);
    if (k === 'properties' || k === '$defs') for (const s of Object.values(v)) keywordsOf(s, out);
    else if (['items', 'additionalProperties', 'anyOf'].includes(k)) keywordsOf(v, out);
  }
  return out;
}
