// The kit under test: its skills copied into a sample the way the README
// installs them (into .claude/skills, without their tests), and the version
// a result is filed under. An outside skill the registry lists (such as
// skill-creator) is fetched at its pinned commit and checked against its
// pinned hash, once per machine, in a private cache.
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fetchAtPin } from '../../cli/lib/fetch.mjs';
import { hashFiles, skillFiles } from '../../cli/lib/hash.mjs';
import { git } from './git.mjs';

/** The registry's entry for an outside skill, or null. */
export function outsideEntry(repoRoot, name) {
  const file = join(repoRoot, 'registry', 'manifest.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).skills.find((s) => s.name === name && s.kind === 'outside') ?? null;
}

/**
 * A private cache for outside skills: a folder of the current user's, mode
 * 0700, never a link. The system's temporary folder is shared on some
 * machines, so the cache is not kept there.
 */
export function privateCache(dir = join(homedir(), '.cache', 'ai-coder-eval', 'outside')) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`the outside-skill cache ${dir} is not a plain folder`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`the outside-skill cache ${dir} belongs to another user`);
  chmodSync(dir, 0o700);
  return dir;
}

/**
 * The files of an outside skill at its pin, as the hash covers them: fetched
 * once into a private cache, read once, and refused unless they hash to the
 * registry's pin. The install writes exactly these bytes, so nothing the hash
 * leaves out (.git, __pycache__, metadata.json, links) reaches the sample.
 * AI_CODER_EVAL_OUTSIDE_DIR (tests only) names a folder of stand-ins, used
 * unchecked, so the runner's tests need no network.
 */
export function outsideSkill(repoRoot, name, { cache, env = process.env } = {}) {
  if (env.AI_CODER_EVAL_OUTSIDE_DIR) {
    const dir = join(env.AI_CODER_EVAL_OUTSIDE_DIR, name);
    return existsSync(join(dir, 'SKILL.md')) ? skillFiles(dir) : null;
  }
  const entry = outsideEntry(repoRoot, name);
  if (!entry) return null;
  if (!entry.hash) throw new Error(`${name}: the registry pins no hash, so the eval cannot check it`);
  const root = privateCache(cache);
  const dir = join(root, `${name}-${entry.commit}`);
  if (!existsSync(join(dir, 'SKILL.md'))) {
    const work = mkdtempSync(join(root, '.fetch-'));
    try {
      rmSync(dir, { recursive: true, force: true });
      renameSync(fetchAtPin(entry, work), dir);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  const files = skillFiles(dir);
  const hash = hashFiles(files);
  if (hash !== entry.hash) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`${name} at ${entry.commit} hashes ${hash}, the registry pins ${entry.hash}; the cached copy was removed, so the next run fetches it again`);
  }
  return files;
}

/** A kit skill's files: from this repository's agents/skills, or the registry's outside list. */
export function kitFiles(repoRoot, name, options) {
  const own = join(repoRoot, 'agents', 'skills', name);
  if (existsSync(join(own, 'SKILL.md'))) return { dir: own };
  const files = outsideSkill(repoRoot, name, options);
  if (files?.some((f) => f.path === 'SKILL.md')) return { files };
  throw new Error(`the kit has no skill ${name}`);
}

export function installKit(repoRoot, dest, names, options) {
  for (const name of names) {
    const src = kitFiles(repoRoot, name, options);
    const to = join(dest, '.claude', 'skills', name);
    if (src.files) {
      for (const f of src.files) {
        if (f.path.split('/').some((part) => part === '' || part === '..' || part === '.')) throw new Error(`${name}: refusing a file path that leaves the skill folder: ${f.path}`);
        mkdirSync(dirname(join(to, f.path)), { recursive: true });
        writeFileSync(join(to, f.path), f.content);
      }
      continue;
    }
    cpSync(src.dir, to, { recursive: true });
    rmSync(join(to, 'tests'), { recursive: true, force: true });
  }
}

/** A skill's metadata.version, read from its SKILL.md front matter. */
export function skillVersion(skillDir) {
  const text = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  return /^\s+version:\s*['"]?([^'"\s]+)/m.exec(front)?.[1] ?? null;
}

/**
 * The kit commit a run tests: HEAD of this repository, marked dirty when the
 * skills or the registry differ from it, since then the result is not that
 * commit's.
 */
export function kitVersion(repoRoot, names) {
  const commit = git(repoRoot, ['rev-parse', 'HEAD']);
  const dirty = git(repoRoot, ['status', '--porcelain', '--', 'agents/skills', 'registry/manifest.json']) !== '';
  // An outside skill has no version of ours: it is known by its pinned commit.
  const version = (n) => {
    const own = join(repoRoot, 'agents', 'skills', n);
    if (existsSync(join(own, 'SKILL.md'))) return skillVersion(own);
    const entry = outsideEntry(repoRoot, n);
    return entry ? `outside@${entry.commit.slice(0, 7)}` : null;
  };
  const skills = Object.fromEntries(names.map((n) => [n, version(n)]));
  return { id: `${commit.slice(0, 7)}${dirty ? '-dirty' : ''}`, commit, dirty, skills };
}
