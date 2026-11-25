// The registry manifest: which skills a bundle holds, each pinned to a commit.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const KINDS = ['generic', 'aoh', 'outside'];
const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^([0-9a-f]{64})?$/;
const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const REGISTRY = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\.git$/;

const fail = (where, message) => {
  throw new Error(`manifest: ${where}: ${message}`);
};

// A relative path inside a repository: `/`-separated, no empty, `.` or `..` part.
export function isInsidePath(path) {
  if (typeof path !== 'string' || path === '' || path.includes('\\') || path.startsWith('/')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function checkEntry(s, i) {
  const where = `skills[${i}]${typeof s?.name === 'string' ? ` (${s.name})` : ''}`;
  if (!s || typeof s !== 'object') fail(where, 'must be an object');
  if (typeof s.name !== 'string' || !NAME.test(s.name)) fail(where, 'name must be lowercase letters, digits, ".", "_" or "-"');
  if (!KINDS.includes(s.kind)) fail(where, `kind must be one of ${KINDS.join(', ')}`);
  if (typeof s.source !== 'string' || s.source.trim() === '' || s.source.startsWith('-')) fail(where, 'source must be a git address');
  if (typeof s.commit !== 'string' || !COMMIT.test(s.commit)) fail(where, 'commit must be a full 40-character lowercase hex id, never a branch or tag');
  if (!isInsidePath(s.path)) fail(where, 'path must be relative, use "/", and stay inside the repository');
  if (typeof s.licence !== 'string' || s.licence.trim() === '') fail(where, 'licence is required');
  if (s.hash !== undefined && (typeof s.hash !== 'string' || !HASH.test(s.hash))) fail(where, 'hash must be empty or 64 lowercase hex characters');
  if (s.requires !== undefined) {
    if (!Array.isArray(s.requires) || s.requires.some((r) => typeof r !== 'string' || !NAME.test(r))) fail(where, 'requires must be a list of skill names');
    if (new Set(s.requires).size !== s.requires.length) fail(where, 'requires names a skill twice');
  }
}

const requiresOf = (s) => s.requires ?? [];

// Every skill a skill requires is in the manifest, and no chain of requires
// comes back to where it started.
function checkRequires(skills) {
  const byName = new Map(skills.map((s) => [s.name, s]));
  for (const s of skills) {
    for (const r of requiresOf(s)) if (!byName.has(r)) fail(`skills (${s.name})`, `requires "${r}", which the manifest does not list`);
  }
  const done = new Set();
  const visit = (name, path) => {
    if (path.includes(name)) fail('requires', `circular: ${[...path.slice(path.indexOf(name)), name].join(' requires ')}`);
    if (done.has(name)) return;
    for (const r of requiresOf(byName.get(name))) visit(r, [...path, name]);
    done.add(name);
  };
  for (const s of skills) visit(s.name, []);
}

/**
 * The skills to bundle, each after every skill it requires: the named ones
 * (all when `names` is empty) and, pulled in, everything they require.
 */
export function selectSkills(manifest, names = []) {
  const byName = new Map(manifest.skills.map((s) => [s.name, s]));
  for (const n of names) if (!byName.has(n)) throw new Error(`manifest: no skill named "${n}"`);
  const out = [];
  const add = (name) => {
    if (out.includes(byName.get(name))) return;
    for (const r of requiresOf(byName.get(name))) add(r);
    out.push(byName.get(name));
  };
  for (const n of names.length ? names : manifest.skills.map((s) => s.name)) add(n);
  return out;
}

export function parseManifest(data) {
  if (!data || data.version !== 1) fail('version', 'must be 1');
  if (typeof data.registry !== 'string' || !REGISTRY.test(data.registry)) {
    fail('registry', 'must be the https GitHub address (ending .git) that the bundle stands in for');
  }
  if (!Array.isArray(data.skills) || data.skills.length === 0) fail('skills', 'must be a non-empty list');
  const seen = new Set();
  data.skills.forEach((s, i) => {
    checkEntry(s, i);
    if (seen.has(s.name)) fail(`skills[${i}]`, `duplicate name "${s.name}"`);
    seen.add(s.name);
  });
  checkRequires(data.skills);
  return data;
}

export function loadManifest(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`manifest: cannot read ${file}: ${error.message}`);
  }
  return parseManifest(data);
}

// `owner/repo` of the registry address, the form `npx skills add` takes with `@<tag>`.
export function registryShorthand(registry) {
  const [, owner, repo] = REGISTRY.exec(registry);
  return `${owner}/${repo}`;
}

// The `name` in a SKILL.md's frontmatter.
export function readSkillName(dir) {
  const file = join(dir, 'SKILL.md');
  let kind;
  try {
    kind = lstatSync(file);
  } catch {
    throw new Error(`no SKILL.md in ${dir}`);
  }
  // Never follow a link: it could point anywhere on the machine building the bundle.
  if (!kind.isFile()) throw new Error(`SKILL.md in ${dir} is not a regular file`);
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
  const name = front && /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(front[1]);
  if (!name) throw new Error(`SKILL.md in ${dir} has no name in its frontmatter`);
  return name[1];
}

export function checkSkillName(entry, dir) {
  const own = readSkillName(dir);
  if (own !== entry.name) throw new Error(`manifest name "${entry.name}" differs from the skill's own name "${own}"`);
}
