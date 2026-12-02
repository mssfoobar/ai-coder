// `aikit skills install --pack`: put a pack's skills where agents read them,
// after the same checks a bundle makes.
//
// 1. Resolve the pack (its own skills and those it `uses`).
// 2. Check every skill: fetched at its pin, its hash as the pack records it,
//    every reviewed file still as reviewed (`fileHash`), and a clean scan with
//    only the reviewed hits and partial files. One failure stops the install.
// 3. Plan: a skill folder already there is left alone when its content is the
//    same, replaced when aikit installed it and nobody has changed it since,
//    and otherwise refused (unless --replace). A link or a file is always
//    refused. In project scope, each tool's link to the shared folder must be
//    there already or free to make (layout.mjs). One refusal stops the install.
// 4. Copy the checked bytes, each skill through a work folder beside it and one
//    rename, and record each skill once it is in place. Then make the tool
//    links and the `.gitattributes` line.
//
// Nothing is written before steps 2 and 3 pass for every skill. A failure in
// step 4 (a full disk) can leave some skills new and some old; the record
// says which, and the next run finishes the job. The record
// (`.agents/aikit-skills.json` in a project) is how a later run knows a folder
// is aikit's. A record in the old place, `.claude/aikit-skills.json`, is read
// and moved.
import { closeSync, lstatSync, mkdirSync, openSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkEntry, copySkill } from './bundle.mjs';
import { skillFiles, skillHash } from './hash.mjs';
import { foldedTwins, selectSkills } from './manifest.mjs';
import { resolvePack } from './resolve.mjs';
import { NAME } from './name.mjs';
import { canLink, DEFAULT_TOOLS, ensureAttributes, linkedPathProblem, NO_LINKS, OLD_RECORD_DIR, planLink, RECORD_DIR, SHARED, toolLink, writeLink } from './layout.mjs';

export const SCOPES = ['project', 'user'];
export const RECORD = `${NAME}-skills.json`;

// Claude Code's own folder for user scope: `$CLAUDE_CONFIG_DIR` when set, else `~/.claude`.
export function claudeDir({ home, env }) {
  return env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home ?? homedir(), '.claude');
}

/**
 * Where a scope's skills and record go. A project: the shared folder
 * `.agents/skills`, the record in `.agents`, and the old record's place. The
 * user: Claude Code's own folder, as before.
 */
export function installPaths({ scope, dir, home, env = process.env }) {
  if (scope === 'project') {
    const root = resolve(dir ?? '.');
    return { root, target: join(root, SHARED), record: join(root, RECORD_DIR, RECORD), oldRecord: join(root, OLD_RECORD_DIR, RECORD) };
  }
  const claude = claudeDir({ home, env });
  return { root: null, target: join(claude, 'skills'), record: join(claude, RECORD), oldRecord: null };
}

const exists = (file) => {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
};

function readRecord(file) {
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
  if (!data || data.version !== 1 || typeof data.skills !== 'object' || data.skills === null || Array.isArray(data.skills)) {
    throw new Error(`${file} is not an ${NAME} install record; move it away and install again`);
  }
  return data;
}

// A reason the checked files cannot be copied as they are, found before
// anything is written: a backslash in a name (the copy refuses it), or two
// names that differ only in letter case (one would overwrite the other on a
// disk that ignores case, and the copy would not be what was checked).
export function fileNameProblem(files) {
  const slash = files.find((f) => f.name.includes('\\'));
  if (slash) return `a file name holds a backslash: ${slash.name}`;
  // Every folder on a path counts too, and so does Unicode normal form.
  const twins = foldedTwins(files.map((f) => f.name));
  return twins ? `two file names differ only in letter case or Unicode form: ${twins[0]} and ${twins[1]}` : null;
}

// True when the folder holds exactly the files its hash covers: no link, no
// special file, and nothing the hash leaves out (`.git`, `metadata.json` and
// the like). Only such a folder may be replaced without --replace: replacing
// deletes it, and the hash cannot show a change to what it leaves out.
function onlyHashed(dir) {
  const hashed = new Set(skillFiles(dir).map((f) => f.name));
  const walk = (at, prefix) => readdirSync(at, { withFileTypes: true }).every((e) => {
    if (e.isDirectory()) return walk(join(at, e.name), `${prefix}${e.name}/`);
    return e.isFile() && hashed.delete(`${prefix}${e.name}`);
  });
  return walk(dir, '') && hashed.size === 0;
}

// What to do with one checked skill at `target`: install, update, leave
// unchanged, or a reason to refuse. A silent update needs a folder aikit
// installed from the same source and path, unchanged since, holding nothing
// the hash leaves out.
function plan(entry, hash, target, recorded, replace) {
  let stat;
  try {
    stat = lstatSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') return { action: 'installed' };
    throw error;
  }
  if (!stat.isDirectory()) return { refuse: `${target} is not a plain folder (a link or a file); move it away first` };
  let current;
  try {
    current = skillHash(target);
  } catch (error) {
    return { refuse: `${target} cannot be read (${error.message}); move it away first` };
  }
  if (current === hash) return { action: 'unchanged' };
  if (replace) return { action: 'updated', exists: true };
  const fix = 'move it away, or pass --replace to overwrite it';
  if (!recorded) return { refuse: `${target} exists and was not installed by ${NAME}; ${fix}` };
  if (recorded.source !== entry.source || recorded.path !== entry.path) return { refuse: `${target} was installed from ${recorded.source} ${recorded.path} (pack ${recorded.pack}), not ${entry.source} ${entry.path}; ${fix}` };
  if (recorded.hash !== current) return { refuse: `${target} differs from what ${NAME} installed (changed by hand?); ${fix}` };
  if (!onlyHashed(target)) return { refuse: `${target} holds files ${NAME} did not install (a link, or a .git, __pycache__, __pypackages__ or metadata.json the skill hash leaves out), which replacing would delete; ${fix}` };
  return { action: 'updated', exists: true };
}

// Copy one checked skill into place through a work folder beside it: the copy
// is hashed again, then swapped in with renames. If the swap fails, the old
// folder goes back; if that fails too, the work folder is kept and named.
function writeSkill(p, { afterCopy = () => {}, rename = renameSync } = {}) {
  const temp = mkdtempSync(join(dirname(p.at), `.${NAME}-${p.entry.name}-`));
  let keep = false;
  try {
    const fresh = join(temp, 'new');
    copySkill(p.files, fresh);
    afterCopy(p, fresh);
    const copied = skillHash(fresh);
    if (copied !== p.hash) throw new Error(`the copy hashes to ${copied}, not ${p.hash} (file names that differ only in letter case?)`);
    if (p.exists) rename(p.at, join(temp, 'old'));
    try {
      rename(fresh, p.at);
    } catch (error) {
      if (p.exists) {
        try {
          rename(join(temp, 'old'), p.at);
        } catch {
          keep = true;
          throw new Error(`${error.message}; the old folder is kept at ${join(temp, 'old')}`);
        }
      }
      throw error;
    }
  } finally {
    if (!keep) rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * Install the pack in `packFile` into the skills folder for `scope`
 * ('project': the shared `<dir>/.agents/skills`, with a link for each tool
 * that reads elsewhere; 'user': `~/.claude/skills`). `skills`
 * names some skills (each brings what it requires); empty means all.
 * Returns { target, record, results: [{ name, pack, hash, action }], links: [{ tool, path, target, action }] }.
 */
// `hooks` is for tests: `beforeCopy(p)` and `afterCopy(p, folder)` run around
// each skill's copy, and `rename` stands in for renameSync.
export function installPack({ packFile, scope = 'project', dir, home, skills = [], replace = false, scanner, env = process.env, log = () => {}, hooks = {} }) {
  if (!SCOPES.includes(scope)) throw new Error(`scope must be project or user, got ${scope}`);
  const paths = installPaths({ scope, dir, home, env });
  const { target, record: recordFile } = paths;
  // The old record is read only when the new one is not there yet.
  // A link where the layout writes would send the writes outside the project.
  const linked = paths.root === null ? null : linkedPathProblem(paths.root);
  if (linked) throw new Error(`nothing was installed: ${linked}`);
  const moving = paths.oldRecord !== null && !exists(recordFile) && exists(paths.oldRecord);
  const record = readRecord(moving ? paths.oldRecord : recordFile);
  // Each tool's link, checked before anything is fetched or written.
  const links = paths.root === null ? [] : DEFAULT_TOOLS.map((tool) => ({ ...toolLink(paths.root, tool) })).map((l) => ({ ...l, ...planLink(l) }));
  const badLink = links.filter((l) => l.refuse);
  if (badLink.length) throw new Error(`nothing was installed: ${badLink.map((l) => l.refuse).join('; ')}`);
  const work = realpathSync(mkdtempSync(join(tmpdir(), `${NAME}-install-`)));
  try {
    if (links.some((l) => l.action === 'linked') && !canLink(work, hooks.symlink)) throw new Error(`nothing was installed: ${NO_LINKS}`);
    const resolved = resolvePack(packFile, { work });
    const chosen = selectSkills({ skills: resolved.skills }, skills);
    const checked = chosen.map((entry) => {
      log(`${entry.name} (${entry.pack}): checking ${entry.source} at ${entry.commit}`);
      try {
        return { entry, ...checkEntry(entry, { work, scanner, env }) };
      } catch (error) {
        throw new Error(`${entry.name}: ${error.message} (a skill of pack ${entry.pack})`);
      }
    });
    const named = checked.map((c) => [c, fileNameProblem(c.files)]).filter(([, problem]) => problem);
    if (named.length) throw new Error(`nothing was installed: ${named.map(([c, problem]) => `${c.entry.name}: ${problem}`).join('; ')}`);
    const planned = checked.map((c) => ({ ...c, at: join(target, c.entry.name), ...plan(c.entry, c.hash, join(target, c.entry.name), Object.hasOwn(record.skills, c.entry.name) ? record.skills[c.entry.name] : undefined, replace) }));
    const refused = planned.filter((p) => p.refuse);
    if (refused.length) throw new Error(`nothing was installed: ${refused.map((p) => `${p.entry.name}: ${p.refuse}`).join('; ')}`);

    mkdirSync(target, { recursive: true });
    const save = () => {
      // A new file, then a rename: a crash never leaves half a record.
      // `wx`: the part file is always new, never a link or file already there.
      const part = `${recordFile}.${process.pid}.part`;
      const fd = openSync(part, 'wx');
      try {
        try {
          writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`);
        } finally {
          closeSync(fd);
        }
        renameSync(part, recordFile);
      } catch (error) {
        rmSync(part, { force: true });
        throw error;
      }
    };
    // The old record moves first, so the two never disagree.
    if (moving) {
      save();
      rmSync(paths.oldRecord);
    }
    // The record follows the folders one skill at a time, so a failure partway
    // leaves it true to what is on disk.
    const remember = (p) => {
      const { name, pack, source, commit, path } = p.entry;
      const next = { hash: p.hash, pack, source, commit, path };
      if (Object.hasOwn(record.skills, name) && JSON.stringify(record.skills[name]) === JSON.stringify(next)) return;
      record.skills[name] = next;
      save();
    };
    for (const p of planned) {
      if (p.action !== 'unchanged') {
        try {
          hooks.beforeCopy?.(p);
          writeSkill(p, hooks);
        } catch (error) {
          throw new Error(`${p.entry.name}: ${error.message}`);
        }
      }
      remember(p);
    }
    // The line that guards the installed bytes comes before the links.
    if (paths.root !== null) ensureAttributes(paths.root);
    for (const l of links) if (l.action === 'linked') writeLink(l);
    return {
      target, record: recordFile,
      results: planned.map((p) => ({ name: p.entry.name, pack: p.entry.pack, hash: p.hash, action: p.action })),
      links: links.map(({ tool, path, target: to, action }) => ({ tool, path, target: to, action })),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
