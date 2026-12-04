// A pack: which skills a bundle holds, each pinned to a commit, the packs it
// takes skills from (`uses`) and the tools its project needs (`prerequisites`).
// `registry/manifest.json` is the kit's own pack. The loader is strict: a key it
// does not know is an error, so a new key needs a code change and a named use.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAME as NAME_OF_TOOL } from './name.mjs';
import { neverHashed } from './hash.mjs';

export const KINDS = ['own', 'outside'];
// A skill's `path` that names its repository's root. Such a skill takes only
// the files its `files` lists.
export const ROOT = '.';
export const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^([0-9a-f]{64})?$/;
export const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const REGISTRY = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\.git$/;
// A bare program name: no path, no space, nothing a shell would read.
export const COMMAND = /^[A-Za-z0-9._+-]+$/;
export const MIN_VERSION = /^\d+\.\d+(\.\d+)?$/;
// The one argument a tool is run with: a version question, nothing else. A bare
// program name alone would still let a pack run `python3 -c <code>`, `node -e`,
// or `make` with no argument (its default target).
export const VERSION_ARGS = ['--version', '-version', 'version', '-V', '-v'];

// The format's version is `version`, not the pack's. Version 1 is the format
// as packs first shipped; version 2 adds a skill's `accepted` scanner hits and a
// tool's `versionPattern`, and a skill's `partial` files the scanner could not
// read in full; version 3 adds a skill's `files`, the files a skill at its
// repository's root takes. A key from a later version in an earlier file is
// refused, so a reader can tell from `version` alone what a file may hold.
export const FORMATS = [1, 2, 3];
const KEYS = {
  pack: ['version', 'name', 'registry', 'uses', 'skills', 'prerequisites'],
  skill: ['name', 'kind', 'source', 'commit', 'path', 'licence', 'hash', 'requires'],
  use: ['source', 'commit', 'path', 'skills'],
  tool: ['name', 'command', 'args', 'minVersion', 'install'],
  group: ['name', 'anyOf'],
  accepted: ['rule', 'file', 'message', 'reason', 'fileHash'],
  partial: ['file', 'code', 'reason', 'fileHash'],
};
// The format version each later key needs.
const SINCE = {
  skill: { accepted: 2, partial: 2, files: 3 },
  tool: { versionPattern: 2 },
};
// A scanner reason code for a partly read file, such as static_parse_limit.
const REASON_CODE = /^[a-z][a-z_]{2,63}$/;
// The SHA-256 of a reviewed file, as `aikit hash --files` prints it: a review
// covers those bytes only.
const FILE_HASH = /^[0-9a-f]{64}$/;
const checkFileHash = (h, at) => {
  if (typeof h !== 'string' || !FILE_HASH.test(h)) fail(at, `fileHash must be the 64-character SHA-256 of the file as reviewed (${NAME_OF_TOOL} hash <skill folder> --files)`);
};
// A scanner rule id, such as PE3 or AST5.
const RULE = /^[A-Z]{1,6}[0-9]{0,3}$/;
const MAX_PATTERN = 200;
// What a bundle's snapshot adds: where the bundle's commit is, and per skill its
// folder in the bundle, its scan result and the pack it came from.
const SNAPSHOT_KEYS = { pack: ['tag', 'commit', 'builtBy'], skill: ['at', 'scan', 'pack'] };

const fail = (where, message) => {
  throw new Error(`manifest: ${where}: ${message}`);
};

// `later`: the format version each key from a later version needs.
function onlyKeys(object, allowed, where, later = {}) {
  for (const key of Object.keys(object)) {
    if (allowed.includes(key)) continue;
    fail(where, Object.hasOwn(later, key) ? `"${key}" needs format version ${later[key]} ("version": ${later[key]})` : `unknown key "${key}"`);
  }
}

const keysFor = (kind, format) => [...KEYS[kind], ...Object.keys(SINCE[kind] ?? {}).filter((key) => SINCE[kind][key] <= format)];

// One scanner hit a person reviewed and accepted: the rule, the file inside the
// skill folder, optionally text the hit must contain, and the reason.
function checkAccepted(list, where) {
  if (!Array.isArray(list) || list.length === 0) fail(where, 'accepted must be a non-empty list');
  // The scanner matches files and text without regard to case and applies the
  // first matching rule only, so entries on one rule and file may not overlap:
  // one with no message covers every hit there, and would leave the others
  // unmatched; two that differ only in case are one entry.
  const seen = new Map();
  list.forEach((a, j) => {
    const at = `${where}.accepted[${j}]`;
    if (!isObject(a)) fail(at, 'must be an object');
    onlyKeys(a, KEYS.accepted, at);
    if (typeof a.rule !== 'string' || !RULE.test(a.rule)) fail(at, 'rule must be a scanner rule id, such as PE3');
    if (!isInsidePath(a.file)) fail(at, 'file must be a path inside the skill folder');
    if (a.message !== undefined && (typeof a.message !== 'string' || a.message.trim() === '' || a.message.length > 200 || /[\r\n]/.test(a.message))) fail(at, 'message must be one line of text, at most 200 characters');
    if (typeof a.reason !== 'string' || a.reason.trim() === '' || a.reason.length > 300) fail(at, 'reason must say, in at most 300 characters, why the hit is correct as written');
    checkFileHash(a.fileHash, at);
    const spot = `${a.rule} ${a.file.toLowerCase()}`;
    const others = seen.get(spot) ?? [];
    const text = (a.message ?? '').toLowerCase();
    if (others.includes(text)) fail(at, `accepts ${a.rule} in ${a.file} twice`);
    if (others.length && (text === '' || others.includes(''))) fail(at, `overlaps another entry for ${a.rule} in ${a.file}: an entry with no message already covers every such hit there`);
    seen.set(spot, [...others, text]);
  });
}

// Files the scanner could read only in part, each reviewed by a person: the
// file inside the skill folder, the scanner's reason code, and why the file is
// safe as written.
function checkPartial(list, where) {
  if (!Array.isArray(list) || list.length === 0) fail(where, 'partial must be a non-empty list');
  const seen = new Set();
  list.forEach((p, j) => {
    const at = `${where}.partial[${j}]`;
    if (!isObject(p)) fail(at, 'must be an object');
    onlyKeys(p, KEYS.partial, at);
    if (!isInsidePath(p.file)) fail(at, 'file must be a path inside the skill folder');
    if (typeof p.code !== 'string' || !REASON_CODE.test(p.code)) fail(at, 'code must be the scanner\'s reason code, such as static_parse_limit');
    if (p.code === 'reference_missing') fail(at, 'reference_missing never makes an analysis partial; leave it out');
    if (typeof p.reason !== 'string' || p.reason.trim() === '' || p.reason.length > 300) fail(at, 'reason must say, in at most 300 characters, why a person judged the file safe');
    checkFileHash(p.fileHash, at);
    const key = `${p.code} ${p.file}`;
    if (seen.has(key)) fail(at, `names ${p.code} in ${p.file} twice`);
    seen.add(key);
  });
}

// A version pattern is literal text, then one of a few fixed version groups:
// a regular expression in shape, but one that cannot backtrack, since it runs
// inside aikit, not under the tool's time limit. In the text, a character a
// regular expression treats specially is written with a backslash before it.
export const VERSION_GROUPS = ['(\\d+\\.\\d+\\.\\d+)', '(\\d+\\.\\d+(?:\\.\\d+)?)', '(\\d+\\.\\d+)'];
const LITERAL = /^(?:[^\\^$.*+?()[\]{}|]|\\[\\^$.*+?()[\]{}|/-])*$/;
function checkPattern(p, where) {
  const shape = `versionPattern must be literal text followed by one of ${VERSION_GROUPS.join(', ')}, at most ${MAX_PATTERN} characters`;
  if (typeof p !== 'string' || p.length > MAX_PATTERN) fail(where, shape);
  const group = VERSION_GROUPS.find((g) => p.endsWith(g));
  if (!group || !LITERAL.test(p.slice(0, -group.length))) fail(where, shape);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSource = (v) => typeof v === 'string' && v.trim() !== '' && !v.startsWith('-');

// A relative path inside a repository: `/`-separated, no empty, `.` or `..` part.
export function isInsidePath(path) {
  if (typeof path !== 'string' || path === '' || path.includes('\\') || path.includes('\0') || path.startsWith('/')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

// The first two paths that a disk may take for one name, as [earlier, later],
// or null. Every folder on a path counts too (Docs/a and docs/b), and so does
// Unicode normal form: a disk may treat NFC and NFD spellings as one name.
export function foldedTwins(paths) {
  const seen = new Map();
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i += 1) {
      const spelt = parts.slice(0, i).join('/');
      const key = spelt.normalize('NFC').toLowerCase();
      if (seen.has(key) && seen.get(key) !== spelt) return [seen.get(key), spelt];
      seen.set(key, spelt);
    }
  }
  return null;
}

// A path part that some disk reads as git's own folder, by the rule git itself
// uses to refuse a checkout: letter case aside, with the characters HFS+
// ignores (zero-width and direction marks) left out and trailing dots and
// spaces dropped, as Windows drops them; and the short name Windows gives it.
const IGNORED_ON_HFS = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
export function isGitName(part) {
  const name = part.normalize('NFC').replace(IGNORED_ON_HFS, '').replace(/[. ]+$/, '').toLowerCase();
  return name === '.git' || name === 'git~1';
}

// The files a skill at its repository's root takes: paths inside the
// repository, SKILL.md among them, each one the skill hash covers. The scanner
// matches files without regard to case, and a disk may too, so no two may fold
// to one name.
function checkFiles(list, where) {
  if (!Array.isArray(list) || list.length === 0) fail(where, 'files must be a non-empty list of file paths');
  list.forEach((file, j) => {
    const at = `${where}.files[${j}]`;
    if (!isInsidePath(file)) fail(at, 'must be a relative path that uses "/" and stays inside the repository');
    if (neverHashed(file)) fail(at, `${file}: the skill hash never covers it (metadata.json, or a file under .git, __pycache__ or __pypackages__), so the skill cannot take it`);
    if (file.split('/').some(isGitName)) fail(at, `${file}: a part named .git, in any letter case or in a spelling some disk reads as .git, is git's own folder there`);
    if (list.indexOf(file) !== j) fail(at, `${file} is listed twice`);
    const twins = foldedTwins(list.slice(0, j + 1));
    if (twins) fail(at, `${twins[1]} and ${twins[0]} differ only in letter case or Unicode form; the scanner matches files without regard to case, and a disk may take them for one name`);
  });
  if (!list.includes('SKILL.md')) fail(where, 'files must list SKILL.md, the skill\'s own file at the repository root');
}

function checkNames(list, where, what) {
  if (!Array.isArray(list) || list.some((r) => typeof r !== 'string' || !NAME.test(r))) fail(where, `${what} must be a list of skill names`);
  if (new Set(list).size !== list.length) fail(where, `${what} names a skill twice`);
}

function checkEntry(s, i, snapshot, format) {
  const where = `skills[${i}]${typeof s?.name === 'string' ? ` (${s.name})` : ''}`;
  if (!isObject(s)) fail(where, 'must be an object');
  const keys = keysFor('skill', format);
  onlyKeys(s, snapshot ? [...keys, ...SNAPSHOT_KEYS.skill] : keys, where, SINCE.skill);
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
  const root = s.path === ROOT;
  if (!root && !isInsidePath(s.path)) fail(where, 'path must be "." (the repository root) or a folder: relative, using "/", and inside the repository');
  if (root && unpinned) fail(where, 'a skill at the repository root (path ".") must be pinned: give it source and commit');
  if (root && s.files === undefined) fail(where, 'path "." (the repository root) needs files, the list of files the skill takes from it');
  if (!root && s.files !== undefined) fail(where, 'files is allowed only with path "." (the repository root); a folder is taken whole');
  if (s.files !== undefined) checkFiles(s.files, where);
  if (typeof s.licence !== 'string' || s.licence.trim() === '') fail(where, 'licence is required');
  if (s.hash !== undefined && (typeof s.hash !== 'string' || !HASH.test(s.hash))) fail(where, 'hash must be empty or 64 lowercase hex characters');
  if (s.requires !== undefined) checkNames(s.requires, where, 'requires');
  if (s.accepted !== undefined) checkAccepted(s.accepted, where);
  if (s.partial !== undefined) checkPartial(s.partial, where);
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

function checkTool(p, where, format) {
  if (!isObject(p)) fail(where, 'must be an object');
  onlyKeys(p, keysFor('tool', format), where, SINCE.tool);
  if (typeof p.name !== 'string' || p.name.trim() === '') fail(where, 'name is required');
  if (typeof p.command !== 'string' || !COMMAND.test(p.command)) fail(where, 'command must be a bare program name: letters, digits, ".", "_", "+" or "-"');
  if (!Array.isArray(p.args) || p.args.length !== 1 || !VERSION_ARGS.includes(p.args[0])) fail(where, `args must be exactly one of ${VERSION_ARGS.map((a) => JSON.stringify(a)).join(', ')}`);
  if (typeof p.minVersion !== 'string' || !MIN_VERSION.test(p.minVersion)) fail(where, 'minVersion must look like 1.2 or 1.2.3');
  if (p.install !== undefined && (typeof p.install !== 'string' || p.install.trim() === '')) fail(where, 'install must be text');
  if (p.versionPattern !== undefined) checkPattern(p.versionPattern, where);
}

function checkPrerequisite(p, i, format) {
  const where = `prerequisites[${i}]${typeof p?.name === 'string' ? ` (${p.name})` : ''}`;
  if (isObject(p) && p.anyOf !== undefined) {
    onlyKeys(p, KEYS.group, where);
    if (typeof p.name !== 'string' || p.name.trim() === '') fail(where, 'name is required');
    if (!Array.isArray(p.anyOf) || p.anyOf.length === 0) fail(where, 'anyOf must be a non-empty list');
    p.anyOf.forEach((m, j) => checkTool(m, `${where}.anyOf[${j}]`, format));
  } else {
    checkTool(p, where, format);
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
  if (!isObject(data) || !FORMATS.includes(data.version)) fail('version', `must be one of ${FORMATS.join(', ')}: the format's version, not the pack's`);
  onlyKeys(data, snapshot ? [...KEYS.pack, ...SNAPSHOT_KEYS.pack] : KEYS.pack, 'top level');
  const format = data.version;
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
    checkEntry(s, i, snapshot, format);
    if (seen.has(s.name)) fail(`skills[${i}]`, `duplicate name "${s.name}"`);
    seen.add(s.name);
  });
  checkRequires(data.skills);
  if (data.prerequisites !== undefined) {
    if (!Array.isArray(data.prerequisites)) fail('prerequisites', 'must be a list');
    data.prerequisites.forEach((p, i) => checkPrerequisite(p, i, format));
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

// The skill a renamed skill's pointer names: `metadata.renamed-to` in its
// SKILL.md's frontmatter, or null for a skill that was not renamed. A pointer
// is the folder left at a skill's old name for one release.
export function readRenamedTo(dir) {
  const file = join(dir, 'SKILL.md');
  let kind;
  try {
    kind = lstatSync(file);
  } catch {
    throw new Error(`no SKILL.md in ${dir}`);
  }
  if (!kind.isFile()) throw new Error(`SKILL.md in ${dir} is not a regular file`);
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
  // Only inside the metadata block: its indented lines, up to the next top-level key.
  const metadata = /^metadata:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$)|[ \t]*\r?\n)*)/m.exec(front)?.[1] ?? '';
  // And only a key of the block itself: a line indented as its first line is, so neither a key
  // nested deeper nor the text of a block scalar counts.
  const indent = /^([ \t]+)\S/m.exec(metadata)?.[1];
  if (!indent) return null;
  for (const line of metadata.split(/\r?\n/)) {
    if (!line.startsWith(indent) || /^[ \t]/.test(line.slice(indent.length))) continue;
    const to = /^renamed-to:[ \t]*["']?([^"'\s#]+)["']?[ \t]*(?:#.*)?$/.exec(line.slice(indent.length))?.[1];
    if (to) return to;
  }
  return null;
}

export function checkSkillName(entry, dir) {
  const own = readSkillName(dir);
  if (own !== entry.name) throw new Error(`manifest name "${entry.name}" differs from the skill's own name "${own}"`);
}
