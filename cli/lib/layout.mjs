// The skills layout of a project: one shared folder that every agent tool
// reads, and one whole-folder link for each tool that reads somewhere else.
//
//   .agents/skills/              what agents read: installed skills as real
//                                folders, with the kit's record beside it
//   .agents/aikit-skills.json    the record
//   .claude/skills -> ../.agents/skills
//
// Most tools (Codex, Antigravity, Cursor, Gemini CLI, Copilot and others)
// read `.agents/skills` already and need nothing. TOOLS lists the ones that do
// not; supporting another is one row.
import { lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, posix as posixPath, relative, resolve } from 'node:path';
import { NAME } from './name.mjs';

export const SHARED = join('.agents', 'skills');
export const RECORD_DIR = '.agents';
// The record's place before the shared folder: read once, then moved.
export const OLD_RECORD_DIR = '.claude';

// Each tool that does not read `.agents/skills`, and the folder it reads instead.
export const TOOLS = {
  'claude-code': join('.claude', 'skills'),
};
export const DEFAULT_TOOLS = ['claude-code'];

// Git converts line endings in text files unless told not to; that would
// change installed bytes and break the record's hash.
export const ATTRIBUTES_LINE = '.agents/skills/** -text';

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
 * Paths the layout writes through that must not be links: a link there would
 * send the kit's writes outside the project. Returns a reason, or null.
 */
export function linkedPathProblem(dir) {
  const root = resolve(dir);
  const paths = [RECORD_DIR, SHARED, '.gitattributes', ...new Set(Object.values(TOOLS).map((p) => dirname(p)))];
  for (const p of paths) {
    if (stat(join(root, p))?.isSymbolicLink()) return `${posix(p)} is a link; ${NAME} writes there only when it is a plain ${p === '.gitattributes' ? 'file' : 'folder'} inside the project`;
  }
  return null;
}

/** The link a tool needs: where it goes, and what it points at (relative, with `/`). */
export function toolLink(dir, tool) {
  if (!Object.hasOwn(TOOLS, tool)) throw new Error(`${tool} is not a tool ${NAME} knows; it knows ${Object.keys(TOOLS).join(', ')}`);
  const root = resolve(dir);
  const at = join(root, TOOLS[tool]);
  return { tool, path: posix(TOOLS[tool]), at, target: posix(relative(dirname(at), join(root, SHARED))) };
}

/**
 * What one tool link needs: { action: 'linked' | 'unchanged' } or { refuse }.
 * A link that git checked out as a small text file (Windows without link
 * support) is named as such, with the fix.
 */
export function planLink(link) {
  const s = stat(link.at);
  if (!s) return { action: 'linked' };
  if (s.isSymbolicLink()) {
    const now = posix(readlinkSync(link.at));
    if (posixPath.normalize(now).replace(/\/+$/, '') === link.target) return { action: 'unchanged' };
    return { refuse: `${link.path} points at ${now}, not ${link.target}; ${link.tool} must read the shared folder ${posix(SHARED)}` };
  }
  if (s.isFile() && readFileSync(link.at, 'utf8').trim() === link.target) {
    return { refuse: `${link.path} is a text file holding "${link.target}": git checked the link out as a file. Turn on links (on Windows, Developer Mode and \`git config core.symlinks true\`), then \`git checkout -- ${link.path}\`` };
  }
  if (s.isDirectory()) {
    return { refuse: `${link.path} is a folder, not a link to ${posix(SHARED)}: this project keeps its skills in the old place. Move each folder in it into ${posix(SHARED)}, delete its links into ${posix(SHARED)} (OpenSpec makes one per skill; the skill is already there), remove the folder, and run again` };
  }
  return { refuse: `${link.path} is a file, not a link to ${posix(SHARED)}; move it away first` };
}

/**
 * Whether this machine lets the user make a link, tried in `work` (a scratch
 * folder outside the project). On Windows it needs Developer Mode.
 */
export function canLink(work, symlink = symlinkSync) {
  const at = join(work, 'link-probe');
  try {
    symlink('.', at, 'dir');
  } catch {
    return false;
  }
  rmSync(at, { force: true });
  return true;
}

export const NO_LINKS = `this machine cannot make links, and each tool that does not read ${posix(SHARED)} needs one. On Windows, turn on Developer Mode and run \`git config core.symlinks true\`, then run again`;

/** Make the link planned by planLink. */
export function writeLink(link) {
  mkdirSync(dirname(link.at), { recursive: true });
  symlinkSync(link.target, link.at, 'dir');
}

/** True when the project's .gitattributes holds ATTRIBUTES_LINE. */
export function attributesHas(dir) {
  try {
    return readFileSync(join(resolve(dir), '.gitattributes'), 'utf8').split(/\r?\n/).some((l) => l.trim() === ATTRIBUTES_LINE);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Add ATTRIBUTES_LINE to the project's .gitattributes. True when it was added. */
export function ensureAttributes(dir) {
  const file = join(resolve(dir), '.gitattributes');
  if (stat(file)?.isSymbolicLink()) throw new Error(`.gitattributes is a link; ${NAME} writes there only when it is a plain file`);
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (text.split(/\r?\n/).some((l) => l.trim() === ATTRIBUTES_LINE)) return false;
  const sep = text && !text.endsWith('\n') ? '\n' : '';
  // A new file, then a rename: never written through a link.
  const part = `${file}.${process.pid}.part`;
  try {
    writeFileSync(part, `${text}${sep}# Installed skills are copied byte for byte; ${NAME}'s record hashes those bytes.\n${ATTRIBUTES_LINE}\n`, { flag: 'wx' });
    renameSync(part, file);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
  return true;
}
