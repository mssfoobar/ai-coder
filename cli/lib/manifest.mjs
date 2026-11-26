// A pack: which skills a bundle holds, each pinned to a commit, the packs it
// takes skills from (`uses`) and the tools its project needs (`prerequisites`).
// `registry/manifest.json` is the kit's own pack. The loader is strict: a key it
// does not know is an error, so a new key needs a code change and a named use.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const KINDS = ['own', 'outside'];
export const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^([0-9a-f]{64})?$/;
export const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const REGISTRY = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\.git$/;
// A bare program name: no path, no space, nothing a shell would read.
export const COMMAND = /^[A-Za-z0-9._+-]+$/;
const MIN_VERSION = /^\d+\.\d+(\.\d+)?$/;
// The one argument a tool is run with: a version question, nothing else. A bare
// program name alone would still let a pack run `python3 -c <code>`, `node -e`,
// or `make` with no argument (its default target).
export const VERSION_ARGS = ['--version', '-version', 'version', '-V', '-v'];

const KEYS = {
  pack: ['version', 'name', 'registry', 'uses', 'skills', 'prerequisites'],
  skill: ['name', 'kind', 'source', 'commit', 'path', 'licence', 'hash', 'requires'],
  use: ['source', 'commit', 'path', 'skills'],
  tool: ['name', 'command', 'args', 'minVersion', 'install'],
  group: ['name', 'anyOf'],
};
// What a bundle's snapshot adds: where the bundle's commit is, and per skill its
// folder in the bundle, its scan result and the pack it came from.
const SNAPSHOT_KEYS = { pack: ['tag', 'commit', 'builtBy'], skill: ['at', 'scan', 'pack'] };

const fail = (where, message) => {
  throw new Error(`manifest: ${where}: ${message}`);
};

function onlyKeys(object, allowed, where) {
  for (const key of Object.keys(object)) if (!allowed.includes(key)) fail(where, `unknown key "${key}"`);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSource = (v) => typeof v === 'string' && v.trim() !== '' && !v.startsWith('-');

// A relative path inside a repository: `/`-separated, no empty, `.` or `..` part.
export function isInsidePath(path) {
  if (typeof path !== 'string' || path === '' || path.includes('\\') || path.startsWith('/')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function checkNames(list, where, what) {
  if (!Array.isArray(list) || list.some((r) => typeof r !== 'string' || !NAME.test(r))) fail(where, `${what} must be a list of skill names`);
  if (new Set(list).size !== list.length) fail(where, `${what} names a skill twice`);
}

function checkEntry(s, i, snapshot) {
  const where = `skills[${i}]${typeof s?.name === 'string' ? ` (${s.name})` : ''}`;
  if (!isObject(s)) fail(where, 'must be an object');
  onlyKeys(s, snapshot ? [...KEYS.skill, ...SNAPSHOT_KEYS.skill] : KEYS.skill, where);
  if (typeof s.name !== 'string' || !NAME.test(s.name)) fail(where, 'name must be lowercase letters, digits, ".", "_" or "-"');
  if (!KINDS.includes(s.kind)) fail(where, `kind must be one of ${KINDS.join(', ')}`);
  // An own skill may leave out both: it is then this pack's repository, at the
  // commit the pack is read from. An outside skill, and every snapshot entry, is pinned.
  const unpinned = s.kind === 'own' && !snapshot && s.source === undefined && s.commit === undefined;
  if (!unpinned) {
    if (s.kind === 'own' && (s.source === undefined) !== (s.commit === undefined)) fail(where, 'an own skill has both source and commit, or neither');
    if (!isSource(s.source)) fail(where, 'source must be a git address');
    if (typeof s.commit !== 'string' || !COMMIT.test(s.commit)) fail(where, 'commit must be a full 40-character lowercase hex id, never a branch or tag');
  }
  if (!isInsidePath(s.path)) fail(where, 'path must be relative, use "/", and stay inside the repository');
  if (typeof s.licence !== 'string' || s.licence.trim() === '') fail(where, 'licence is required');
  if (s.hash !== undefined && (typeof s.hash !== 'string' || !HASH.test(s.hash))) fail(where, 'hash must be empty or 64 lowercase hex characters');
  if (s.requires !== undefined) checkNames(s.requires, where, 'requires');
}

function checkUse(u, i) {
  const where = `uses[${i}]`;
  if (!isObject(u)) fail(where, 'must be an object');
  onlyKeys(u, KEYS.use, where);
  if (!isSource(u.source)) fail(where, 'source must be a git address');
  if (typeof u.commit !== 'string' || !COMMIT.test(u.commit)) fail(where, 'commit must be a full 40-character lowercase hex id, never a branch or tag');
  if (!isInsidePath(u.path)) fail(where, 'path must be relative, use "/", and stay inside the repository');
  if (u.skills !== undefined) {
    checkNames(u.skills, where, 'skills');
    if (u.skills.length === 0) fail(where, 'skills must name at least one skill; leave it out to take them all');
  }
}

function checkTool(p, where) {
  if (!isObject(p)) fail(where, 'must be an object');
  onlyKeys(p, KEYS.tool, where);
  if (typeof p.name !== 'string' || p.name.trim() === '') fail(where, 'name is required');
  if (typeof p.command !== 'string' || !COMMAND.test(p.command)) fail(where, 'command must be a bare program name: letters, digits, ".", "_", "+" or "-"');
  if (!Array.isArray(p.args) || p.args.length !== 1 || !VERSION_ARGS.includes(p.args[0])) fail(where, `args must be exactly one of ${VERSION_ARGS.map((a) => JSON.stringify(a)).join(', ')}`);
  if (typeof p.minVersion !== 'string' || !MIN_VERSION.test(p.minVersion)) fail(where, 'minVersion must look like 1.2 or 1.2.3');
  if (p.install !== undefined && (typeof p.install !== 'string' || p.install.trim() === '')) fail(where, 'install must be text');
}

function checkPrerequisite(p, i) {
  const where = `prerequisites[${i}]${typeof p?.name === 'string' ? ` (${p.name})` : ''}`;
  if (isObject(p) && p.anyOf !== undefined) {
    onlyKeys(p, KEYS.group, where);
    if (typeof p.name !== 'string' || p.name.trim() === '') fail(where, 'name is required');
    if (!Array.isArray(p.anyOf) || p.anyOf.length === 0) fail(where, 'anyOf must be a non-empty list');
    p.anyOf.forEach((m, j) => checkTool(m, `${where}.anyOf[${j}]`));
  } else {
    checkTool(p, where);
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

// `snapshot`: the manifest a bundle carries, which holds resolved skills only.
export function parseManifest(data, { snapshot = false } = {}) {
  if (!isObject(data)) fail('version', 'must be 1');
  onlyKeys(data, snapshot ? [...KEYS.pack, ...SNAPSHOT_KEYS.pack] : KEYS.pack, 'top level');
  if (data.version !== 1) fail('version', 'must be 1');
  if (data.name !== undefined && (typeof data.name !== 'string' || !NAME.test(data.name))) fail('name', 'must be lowercase letters, digits, ".", "_" or "-"');
  if (typeof data.registry !== 'string' || !REGISTRY.test(data.registry)) {
    fail('registry', 'must be the https GitHub address (ending .git) that the bundle stands in for');
  }
  if (data.uses !== undefined) {
    if (snapshot) fail('uses', 'a snapshot holds resolved skills only');
    if (!Array.isArray(data.uses)) fail('uses', 'must be a list');
    data.uses.forEach(checkUse);
  }
  if (!Array.isArray(data.skills)) fail('skills', 'must be a list');
  if (data.skills.length === 0 && !(data.uses?.length > 0)) fail('skills', 'must be a non-empty list, unless uses takes skills from another pack');
  const seen = new Set();
  data.skills.forEach((s, i) => {
    checkEntry(s, i, snapshot);
    if (seen.has(s.name)) fail(`skills[${i}]`, `duplicate name "${s.name}"`);
    seen.add(s.name);
  });
  checkRequires(data.skills);
  if (data.prerequisites !== undefined) {
    if (!Array.isArray(data.prerequisites)) fail('prerequisites', 'must be a list');
    data.prerequisites.forEach(checkPrerequisite);
  }
  return data;
}

export function loadManifest(file, options) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`manifest: cannot read ${file}: ${error.message}`);
  }
  return parseManifest(data, options);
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
