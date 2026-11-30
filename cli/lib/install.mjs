// `aikit skills install --pack`: put a pack's skills where Claude Code reads
// them, after the same checks a bundle makes.
//
// 1. Resolve the pack (its own skills and those it `uses`).
// 2. Check every skill: fetched at its pin, its hash as the pack records it,
//    every reviewed file still as reviewed (`fileHash`), and a clean scan with
//    only the reviewed hits and partial files. One failure stops the install.
// 3. Plan: a skill folder already there is left alone when its content is the
//    same, replaced when aikit installed it and nobody has changed it since,
//    and otherwise refused (unless --replace). A link or a file is always
//    refused. One refusal stops the install.
// 4. Copy the checked bytes, each skill through a work folder beside it and one
//    rename, and record what was installed.
//
// Nothing is written before steps 2 and 3 pass for every skill. The record
// (`.claude/aikit-skills.json`) is how a later run knows a folder is aikit's.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkEntry, copySkill } from './bundle.mjs';
import { skillHash } from './hash.mjs';
import { selectSkills } from './manifest.mjs';
import { resolvePack } from './resolve.mjs';
import { NAME } from './name.mjs';

export const SCOPES = ['project', 'user'];
export const RECORD = `${NAME}-skills.json`;

// Claude Code's folder for the scope: the project's `.claude`, or the user's
// (`$CLAUDE_CONFIG_DIR` when set, else `~/.claude`).
export function claudeDir({ scope, dir, home, env }) {
  if (scope === 'project') return join(resolve(dir ?? '.'), '.claude');
  return env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home ?? homedir(), '.claude');
}

function readRecord(file) {
  let text;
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

// What to do with one checked skill at `target`: install, update, leave
// unchanged, or a reason to refuse.
function plan(name, hash, target, recorded, replace) {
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
  if (replace || (recorded && recorded.hash === current)) return { action: 'updated', exists: true };
  return {
    refuse: recorded
      ? `${target} differs from what ${NAME} installed (changed by hand?); move it away, or pass --replace to overwrite it`
      : `${target} exists and was not installed by ${NAME}; move it away, or pass --replace to overwrite it`,
  };
}

/**
 * Install the pack in `packFile` into Claude Code's skills folder for `scope`
 * ('project': `<dir>/.claude/skills`; 'user': `~/.claude/skills`). `skills`
 * names some skills (each brings what it requires); empty means all.
 * Returns { target, record, results: [{ name, pack, hash, action }] }.
 */
export function installPack({ packFile, scope = 'project', dir, home, skills = [], replace = false, scanner, env = process.env, log = () => {} }) {
  if (!SCOPES.includes(scope)) throw new Error(`scope must be project or user, got ${scope}`);
  const claude = claudeDir({ scope, dir, home, env });
  const target = join(claude, 'skills');
  const recordFile = join(claude, RECORD);
  const record = readRecord(recordFile);
  const work = realpathSync(mkdtempSync(join(tmpdir(), `${NAME}-install-`)));
  try {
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
    const planned = checked.map((c) => ({ ...c, at: join(target, c.entry.name), ...plan(c.entry.name, c.hash, join(target, c.entry.name), record.skills[c.entry.name], replace) }));
    const refused = planned.filter((p) => p.refuse);
    if (refused.length) throw new Error(`nothing was installed: ${refused.map((p) => `${p.entry.name}: ${p.refuse}`).join('; ')}`);

    mkdirSync(target, { recursive: true });
    for (const p of planned.filter((x) => x.action !== 'unchanged')) {
      const temp = mkdtempSync(join(target, `.${NAME}-${p.entry.name}-`));
      try {
        copySkill(p.files, join(temp, 'new'));
        if (p.exists) renameSync(p.at, join(temp, 'old'));
        try {
          renameSync(join(temp, 'new'), p.at);
        } catch (error) {
          if (p.exists) renameSync(join(temp, 'old'), p.at);
          throw error;
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
    const before = JSON.stringify(record);
    for (const p of planned) {
      const { name, pack, source, commit, path } = p.entry;
      record.skills[name] = { hash: p.hash, pack, source, commit, path };
    }
    if (JSON.stringify(record) !== before) writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`);
    return { target, record: recordFile, results: planned.map((p) => ({ name: p.entry.name, pack: p.entry.pack, hash: p.hash, action: p.action })) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
