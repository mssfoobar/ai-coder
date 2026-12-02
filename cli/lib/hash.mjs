// The open `skills` CLI's content hash (`computedHash` in skills-lock.json),
// computed the way skills 1.9.0 computes it. The README gives the algorithm and
// three test vectors; the details it leaves out follow that version's code:
// - `metadata.json` is left out at any depth, and so is a directory of that name;
// - `.git`, `__pycache__` and `__pypackages__` are left out only as directories;
// - a symlink to the skill folder or to one of its ancestors adds nothing (a loop);
// - anything that is not a file, a directory or a symlink to one is left out;
// - a `\\` in a file name is hashed and sorted as `/`.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const EXCLUDED_FILES = new Set(['metadata.json']);
const EXCLUDED_DIRS = new Set(['.git', '__pycache__', '__pypackages__']);

const excluded = (name, isDirectory) => EXCLUDED_FILES.has(name) || (isDirectory && EXCLUDED_DIRS.has(name));

// True for a relative file path the hash never covers: a `metadata.json` at
// any depth, or anything under a `.git`, `__pycache__` or `__pypackages__` folder.
export function neverHashed(path) {
  const parts = path.split('/');
  return parts.some((part, i) => excluded(part, i < parts.length - 1));
}

function realpathOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function collect(dir, prefix, root, ancestors, out) {
  const real = realpathSync(dir);
  if (ancestors.has(real)) return;
  const branch = new Set(ancestors).add(real);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (excluded(entry.name, entry.isDirectory())) continue;
    const full = join(dir, entry.name);
    const path = prefix + entry.name;
    let isDirectory = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      const target = realpathOrNull(full);
      if (!target || (target !== root && !target.startsWith(root + sep))) continue;
      const kind = statSync(target);
      if (!kind.isDirectory() && !kind.isFile()) continue;
      isDirectory = kind.isDirectory();
      if (isDirectory && excluded(entry.name, true)) continue;
    } else if (!isDirectory && !entry.isFile()) {
      continue;
    }
    if (isDirectory) collect(full, `${path}/`, root, branch, out);
    else out.push({ path: path.split('\\').join('/'), name: path, source: full, content: normalize(readFileSync(full)) });
  }
}

function normalize(content) {
  if (content.includes(0) || !content.includes('\r\n')) return content;
  return Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

// The files the hash covers, in hash order: { path, name, source, content },
// where `path` is what is hashed, `name` the relative name on disk, `source` the
// file on disk and `content` is normalized.
export function skillFiles(dir) {
  const out = [];
  collect(dir, '', realpathSync(dir), new Set(), out);
  return out.sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
}

export function hashFiles(files) {
  const hash = createHash('sha256');
  for (const { path, content } of files) {
    hash.update(Buffer.from(path, 'utf8'));
    hash.update('\0');
    hash.update(String(content.length));
    hash.update('\0');
    hash.update(content);
  }
  return hash.digest('hex');
}

export const skillHash = (dir) => hashFiles(skillFiles(dir));

// Plain SHA-256 of bytes, for checksum lists.
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Each hashed file's own SHA-256, by its path in the skill: the hash a reviewed
// accepted hit or partial file records. Over the raw bytes on disk, the bytes
// the bundle copies, not the skill hash's normalized ones: a change of line
// endings alone is still a change to what was reviewed. A file the skill hash
// leaves out has none.
export const fileHashes = (files) => Object.fromEntries(files.map((f) => [f.path, sha256(readFileSync(f.source))]));
