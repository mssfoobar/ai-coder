// The kit's install record: which skills it installed, from where, at which
// pin and hash. In a project it also names the folder of the project's own
// skills (`own`), when they live outside the shared folder.
//
//   { "version": 1, "own": "agents/skills", "skills": { "<name>": { hash, pack, source, commit, path } } }
import { closeSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { NAME } from './name.mjs';

export const RECORD = `${NAME}-skills.json`;

export const exists = (file) => {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
};

/** The record in `file`, or an empty one when there is none. */
export function readRecord(file) {
  let text;
  try {
    if (lstatSync(file).isSymbolicLink()) throw new Error(`${file} is a link; ${NAME} writes its install record only as a plain file`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, skills: {} };
    throw new Error(`cannot read ${file}: ${error.message}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!data || data.version !== 1 || typeof data.skills !== 'object' || data.skills === null || Array.isArray(data.skills) || (data.own !== undefined && typeof data.own !== 'string')) {
    throw new Error(`${file} is not an ${NAME} install record; move it away and install again`);
  }
  return data;
}

/**
 * Write the record: a new file, then a rename, so a crash never leaves half a
 * record. `wx`: the part file is always new, never a link or file already there.
 */
export function writeRecord(file, record) {
  const part = `${file}.${process.pid}.part`;
  const fd = openSync(part, 'wx');
  try {
    try {
      writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    renameSync(part, file);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}
