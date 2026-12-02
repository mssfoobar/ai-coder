// `aikit adopt`: move an existing project to the shared skills layout.
//
// Before: `.claude/skills` is a real folder of skills (the kit's old install
// place, a team's own skills, OpenSpec's per-skill links), or a link to a
// folder of the project's own skills (`.claude/skills -> ../agents/skills`).
// After: `.agents/skills` holds every skill, `.claude/skills` is a link to it,
// and the record is in `.agents`.
//
// 1. Plan every move, and refuse before moving anything: a name in both
//    folders with different content, or a link leading out of the project.
// 2. Move each entry of `.claude/skills` into `.agents/skills`. A link into
//    `.agents/skills` (OpenSpec writes one per skill) is dropped: the shared
//    folder already holds its skill. Another link keeps what it points at.
//    A folder whose twin in `.agents/skills` holds the same bytes is dropped,
//    and so is Finder's `.DS_Store`.
// 3. Remove the emptied `.claude/skills`. When it was a link to the
//    project's own skills folder, that folder becomes the record's `own`.
// 4. Sync (sync.mjs): the record moves, each tool gets its link, each own
//    skill its link, and `.gitattributes` its line.
//
// It changes files only; the team reviews and commits them as one change.
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { linkedPathProblem, SHARED, TOOLS } from './layout.mjs';
import { syncSkills } from './sync.mjs';

const posix = (p) => p.split('\\').join('/');
const OLD = TOOLS['claude-code'];

function stat(at) {
  try {
    return lstatSync(at);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const inside = (root, p) => p === root || p.startsWith(root + sep);

// Every file under `dir`, by relative path, or null when it holds anything
// but plain files and folders (a link, a socket).
function filesIn(dir, prefix = '', out = new Map()) {
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!filesIn(dir, rel, out)) return null;
    } else if (e.isFile()) out.set(rel, join(dir, rel));
    else return null;
  }
  return out;
}

// The same bytes in the same files, everything included: dropping one copy
// must lose nothing, so the skill hash (which leaves out .git and the like,
// and line endings) is not enough here.
function sameBytes(a, b) {
  const fa = filesIn(a);
  const fb = filesIn(b);
  if (!fa || !fb || fa.size !== fb.size) return false;
  for (const [rel, file] of fa) {
    if (!fb.has(rel) || !readFileSync(file).equals(readFileSync(fb.get(rel)))) return false;
  }
  return true;
}

// Finder's folder notes, never a skill.
const FINDER = '.DS_Store';

/**
 * What adopting the project in `dir` would do, without doing it:
 * { state: 'adopted' | 'fresh' | 'link' | 'folder', own?, moves: [{ name, kind: 'move' | 'relink' | 'drop', from, to?, target? }] }.
 * Throws when the project cannot be adopted as it is.
 */
export function planAdopt({ dir, own }) {
  const root = resolve(dir ?? '.');
  const linked = linkedPathProblem(root);
  if (linked) throw new Error(`nothing was moved: ${linked}`);
  const old = join(root, OLD);
  const shared = join(root, SHARED);
  const s = stat(old);
  if (!s) return { root, state: 'fresh', own, moves: [] };
  if (s.isSymbolicLink()) {
    const now = posix(readlinkSync(old));
    const to = resolve(dirname(old), now);
    if (to === shared) return { root, state: 'adopted', own, moves: [] };
    if (!inside(root, to)) throw new Error(`nothing was moved: ${posix(OLD)} points at ${now}, outside the project`);
    if (!stat(to)?.isDirectory()) throw new Error(`nothing was moved: ${posix(OLD)} points at ${now}, which is not a folder`);
    const folder = posix(relative(root, to));
    if (own !== undefined && posix(own).replace(/\/+$/, '') !== folder) throw new Error(`nothing was moved: ${posix(OLD)} points at ${folder}, not ${own}; leave out --own, or point the link at ${own} first`);
    return { root, state: 'link', own: folder, moves: [{ name: null, kind: 'unlink', from: posix(OLD) }] };
  }
  if (!s.isDirectory()) throw new Error(`nothing was moved: ${posix(OLD)} is a file; move it away first`);
  const moves = [];
  const clashes = [];
  for (const e of readdirSync(old, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const from = join(old, e.name);
    const to = join(shared, e.name);
    const there = stat(to);
    if (e.isSymbolicLink()) {
      const target = resolve(old, readlinkSync(from));
      if (target === to) {
        moves.push({ name: e.name, kind: 'drop', from });
        continue;
      }
      if (!inside(root, target)) {
        clashes.push(`${posix(join(OLD, e.name))} is a link out of the project (${posix(readlinkSync(from))}); move it away first`);
        continue;
      }
      if (there) {
        clashes.push(`${posix(join(OLD, e.name))} and ${posix(join(SHARED, e.name))} both exist`);
        continue;
      }
      moves.push({ name: e.name, kind: 'relink', from, to, target: posix(relative(shared, target)) });
      continue;
    }
    if (e.name === FINDER && e.isFile()) {
      moves.push({ name: null, kind: 'drop', from });
      continue;
    }
    if (there) {
      if (e.isDirectory() && there.isDirectory() && sameBytes(from, to)) moves.push({ name: e.name, kind: 'drop', from });
      else clashes.push(`${posix(join(OLD, e.name))} and ${posix(join(SHARED, e.name))} both exist and differ; keep one`);
      continue;
    }
    moves.push({ name: e.name, kind: 'move', from, to });
  }
  if (clashes.length) throw new Error(`nothing was moved: ${clashes.join('; ')}`);
  return { root, state: 'folder', own, moves };
}

/**
 * Adopt the shared layout in the project in `dir`. `own` names a folder of
 * the project's own skills outside `.agents/skills` (found from the old link
 * when there was one). Returns { state, own, moved: [{ name, kind }], sync }.
 */
export function adoptRepo({ dir, own }) {
  const plan = planAdopt({ dir, own });
  const { root } = plan;
  const shared = join(root, SHARED);
  const old = join(root, OLD);
  if (plan.state === 'link') rmSync(old);
  if (plan.state === 'folder') {
    mkdirSync(shared, { recursive: true });
    for (const m of plan.moves) {
      if (m.kind === 'drop') rmSync(m.from, { recursive: true });
      else if (m.kind === 'move') renameSync(m.from, m.to);
      else {
        symlinkSync(m.target, m.to, 'dir');
        rmSync(m.from);
      }
    }
    rmdirSync(old);
  }
  const sync = syncSkills({ dir: root, own: plan.own });
  return { state: plan.state, own: plan.own, moved: plan.moves.filter((m) => m.name).map(({ name, kind }) => ({ name, kind })), sync };
}
