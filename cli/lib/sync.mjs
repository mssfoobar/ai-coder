// `aikit skills sync`: make a project's shared skills folder match what it
// should hold, with no network and no scanner. `--check` compares and writes
// nothing, for CI.
//
// What it keeps true:
// - each tool in layout.mjs's TOOLS has its one link to `.agents/skills`;
// - when the record names a folder of the project's own skills (`own`, such as
//   `agents/skills`), each skill there has one relative link in
//   `.agents/skills`, and a link whose skill is gone is removed;
// - `.gitattributes` holds the line that keeps git from changing installed bytes;
// - each installed skill in the record is there, with the hash it was
//   installed with (check only reports this; a new install fixes it).
//
// Links are relative, so a fresh clone or worktree has them at checkout.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix as posixPath, relative, resolve, sep } from 'node:path';
import { skillHash } from './hash.mjs';
import { ATTRIBUTES_LINE, attributesHas, DEFAULT_TOOLS, ensureAttributes, canLink, linkedPathProblem, NO_LINKS, OLD_RECORD_DIR, planLink, RECORD_DIR, SHARED, toolLink, writeLink } from './layout.mjs';
import { NAME } from './name.mjs';
import { exists, readRecord, RECORD, writeRecord } from './record.mjs';

const posix = (p) => p.split('\\').join('/');

function stat(at) {
  try {
    return lstatSync(at);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The project's own skills folder, checked: relative to the project, inside
 * it, a real folder, and not the shared folder. Returns its full path.
 */
export function ownFolder(root, own) {
  if (typeof own !== 'string' || !own.trim()) throw new Error('the own skills folder must be a path inside the project, such as agents/skills');
  if (isAbsolute(own)) throw new Error(`the own skills folder must be relative to the project, not ${own}`);
  const full = resolve(root, own);
  const rel = relative(root, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`the own skills folder ${own} is not inside the project`);
  // Compared as a disk that ignores letter case would: .Agents/Skills is .agents/skills there.
  const relF = fold(posix(rel));
  const sharedF = fold(posix(SHARED));
  if (relF === sharedF || relF.startsWith(`${sharedF}/`)) throw new Error(`the own skills folder cannot be ${posix(SHARED)} itself: skills written there need no link`);
  if (sharedF.startsWith(`${relF}/`)) throw new Error(`the own skills folder cannot hold ${posix(SHARED)}`);
  const s = stat(full);
  if (!s || !s.isDirectory()) throw new Error(`the own skills folder ${own} is not a folder`);
  // A link on the way (agents -> elsewhere) would lead out of the project.
  const real = realpathSync(full);
  const realRoot = realpathSync(root);
  if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new Error(`the own skills folder ${own} leads out of the project, to ${real}`);
  return full;
}

// Names as a disk that ignores letter case and Unicode form would compare them.
const fold = (name) => name.normalize('NFC').toLowerCase();

// The skills in the own folder: each subfolder holding a SKILL.md.
function ownSkills(full) {
  return readdirSync(full, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(full, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

/**
 * Everything the layout needs, without writing: { ops, problems }. Each op is
 * one change sync makes ({ kind: 'tool-link' | 'link' | 'relink' | 'unlink' |
 * 'attributes', path, target? }); `tools` lists each tool's link and
 * whether it is made or already there. Each problem is a sentence sync cannot fix
 * by itself; `block: true` marks one an install must stop on.
 * `installing` names skills an install is about to put in the shared folder.
 */
export function planLayout({ root, record, tools = DEFAULT_TOOLS, installing = [] }) {
  const shared = join(root, SHARED);
  const ops = [];
  const problems = [];
  // A link where the layout writes would send the writes outside the project.
  const linked = linkedPathProblem(root);
  if (linked) return { ops, problems: [{ block: true, text: linked }], tools: [] };
  const toolLinks = [];
  // Names in the shared folder this plan already speaks for.
  const handled = new Set();
  for (const tool of tools) {
    const link = toolLink(root, tool);
    const p = planLink(link);
    if (p.refuse) problems.push({ block: true, text: p.refuse });
    else {
      toolLinks.push({ tool, path: link.path, target: link.target, action: p.action });
      if (p.action === 'linked') ops.push({ kind: 'tool-link', path: link.path, target: link.target, link });
    }
  }
  if (!attributesHas(root)) ops.push({ kind: 'attributes', path: '.gitattributes', target: ATTRIBUTES_LINE });

  if (record.own !== undefined) {
    let full;
    try {
      full = ownFolder(root, record.own);
    } catch (error) {
      problems.push({ block: true, text: error.message });
    }
    if (full) {
      const names = ownSkills(full);
      for (const name of names.filter((n) => n.includes('\\'))) problems.push({ text: `${record.own}/${name}: a skill folder name holds a backslash, which a link cannot name on every system; rename it` });
      const want = new Map(names.filter((n) => !n.includes('\\')).map((name) => [name, `${posix(relative(shared, full))}/${name}`]));
      const installingF = new Set(installing.map(fold));
      for (const name of want.keys()) handled.add(name);
      for (const name of installing) {
        if ([...want.keys()].some((n) => fold(n) === fold(name))) problems.push({ block: true, text: `${name} is both a skill being installed and one of this project's own skills in ${record.own}; rename one` });
      }
      for (const [name, target] of want) {
        const at = join(shared, name);
        const path = posix(join(SHARED, name));
        const s = stat(at);
        if (!s) {
          if (!installingF.has(fold(name))) ops.push({ kind: 'link', path, target, at });
        } else if (s.isSymbolicLink()) {
          const now = posix(readlinkSync(at));
          if (posixPath.normalize(now).replace(/\/+$/, '') !== target) ops.push({ kind: 'relink', path, target, at, was: now });
        } else if (s.isFile() && readFileSync(at, 'utf8').trim() === target) {
          problems.push({ text: `${path} is a text file holding "${target}": git checked the link out as a file. Turn on links (on Windows, Developer Mode and \`git config core.symlinks true\`), then \`git checkout -- ${path}\`` });
        } else {
          problems.push({ block: true, text: `${path} is ${s.isDirectory() ? 'a folder' : 'a file'}, and ${record.own}/${name} is one of this project's own skills: two skills of one name. Rename one, or move the folder away` });
        }
      }
      // Links into the own folder whose skill is gone.
      if (stat(shared)?.isDirectory()) {
        for (const e of readdirSync(shared, { withFileTypes: true })) {
          if (!e.isSymbolicLink() || want.has(e.name)) continue;
          const at = join(shared, e.name);
          const to = resolve(shared, readlinkSync(at));
          if (to === full || to.startsWith(full + sep)) {
            ops.push({ kind: 'unlink', path: posix(join(SHARED, e.name)), at });
            handled.add(e.name);
          }
        }
      }
    }
  }
  // Any other link in the shared folder that leads nowhere.
  if (stat(shared)?.isDirectory()) {
    for (const e of readdirSync(shared, { withFileTypes: true })) {
      const at = join(shared, e.name);
      if (!e.isSymbolicLink() || handled.has(e.name)) continue;
      if (!existsSync(at)) problems.push({ text: `${posix(join(SHARED, e.name))} is a link to ${posix(readlinkSync(at))}, which is not there` });
    }
  }
  return { ops, problems, tools: toolLinks };
}

// The changes that make a link.
export const LINKING = ['tool-link', 'link', 'relink'];

/** Make the changes planLayout found; the .gitattributes line first, as it guards installed bytes. */
export function applyLayout(root, ops) {
  for (const op of [...ops.filter((o) => o.kind === 'attributes'), ...ops.filter((o) => o.kind !== 'attributes')]) {
    if (op.kind === 'tool-link') writeLink(op.link);
    else if (op.kind === 'attributes') ensureAttributes(root);
    else if (op.kind === 'unlink') rmSync(op.at);
    else {
      if (op.kind === 'relink') rmSync(op.at);
      symlinkSync(op.target, op.at, 'dir');
    }
  }
}

// What each change means, said as a check finds it.
const MISSING = {
  'tool-link': (o) => `${o.path} is missing: it should be a link to ${o.target}`,
  link: (o) => `${o.path} is missing: it should be a link to ${o.target}`,
  relink: (o) => `${o.path} points at ${o.was}, not ${o.target}`,
  unlink: (o) => `${o.path} is a link to a skill that is gone`,
  attributes: () => `.gitattributes lacks the line ${ATTRIBUTES_LINE}`,
};
// What each change is, said as sync makes it.
export const DONE = { 'tool-link': 'linked', link: 'linked', relink: 'relinked', unlink: 'removed', attributes: 'added' };

// Each installed skill in the record: there, and unchanged since its install.
function installedProblems(root, record) {
  const out = [];
  for (const [name, entry] of Object.entries(record.skills)) {
    const at = join(root, SHARED, name);
    const path = posix(join(SHARED, name));
    const s = stat(at);
    if (!s) out.push(`${path} is in the record but not there; install again`);
    else if (!s.isDirectory()) out.push(`${path} is in the record but is not a folder`);
    else if (skillHash(at) !== entry.hash) out.push(`${path} differs from what ${NAME} installed (changed by hand, or its line endings converted?); install again, or install with --replace`);
  }
  return out;
}

/**
 * Sync the layout of the project in `dir`, or with `check` only compare it.
 * `own` sets the record's own skills folder (written by sync, compared by
 * check). A record still in the old place is moved (check reports it).
 * Returns { changes: [{ action, path, target? }], problems: [text] }.
 */
export function syncSkills({ dir, own, check = false, symlink }) {
  const root = resolve(dir ?? '.');
  const file = join(root, RECORD_DIR, RECORD);
  const old = join(root, OLD_RECORD_DIR, RECORD);
  const moving = !exists(file) && exists(old);
  const record = readRecord(moving ? old : file);
  const problems = [];
  const changes = [];
  let write = moving;
  if (moving && check) problems.push(`the record is still at ${posix(join(OLD_RECORD_DIR, RECORD))}; run \`${NAME} skills sync\` to move it to ${posix(join(RECORD_DIR, RECORD))}`);
  if (own !== undefined) {
    const value = posix(own).replace(/\/+$/, '');
    ownFolder(root, value);
    if (record.own !== value) {
      if (check) problems.push(`the record names ${record.own === undefined ? 'no own skills folder' : `${record.own} as the own skills folder`}, not ${value}; run \`${NAME} skills sync --own ${value}\``);
      else {
        record.own = value;
        write = true;
      }
    }
  }
  const plan = planLayout({ root, record });
  const unfixable = [...plan.problems.map((p) => p.text), ...installedProblems(root, record)];
  if (check) return { changes, problems: [...plan.ops.map((o) => MISSING[o.kind](o)), ...problems, ...unfixable] };
  // A link where the layout writes: change nothing.
  if (plan.problems.some((p) => p.block) && linkedPathProblem(root)) return { changes, problems: unfixable };
  if (plan.ops.some((o) => LINKING.includes(o.kind))) {
    const work = mkdtempSync(join(tmpdir(), `${NAME}-sync-`));
    try {
      if (!canLink(work, symlink)) return { changes, problems: [NO_LINKS, ...unfixable] };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  if (write) {
    mkdirSync(join(root, RECORD_DIR), { recursive: true });
    writeRecord(file, record);
    if (moving) {
      rmSync(old);
      changes.push({ action: 'moved', path: posix(join(RECORD_DIR, RECORD)), target: posix(join(OLD_RECORD_DIR, RECORD)) });
    }
  }
  mkdirSync(join(root, SHARED), { recursive: true });
  applyLayout(root, plan.ops);
  changes.push(...plan.ops.map((o) => ({ action: DONE[o.kind], path: o.path, ...(o.kind === 'attributes' ? {} : o.target ? { target: o.target } : {}) })));
  return { changes, problems: unfixable };
}
