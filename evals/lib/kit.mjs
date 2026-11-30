// The kit under test: its skills copied into a sample the way the README
// installs them (into .claude/skills, without their tests), and the version
// a result is filed under. An outside skill the registry lists (such as
// skill-creator) is fetched at its pinned commit and checked against its
// pinned hash, once per machine.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchAtPin } from '../../cli/lib/fetch.mjs';
import { skillHash as packHash } from '../../cli/lib/hash.mjs';
import { git } from './git.mjs';

/** The registry's entry for an outside skill, or null. */
export function outsideEntry(repoRoot, name) {
  const file = join(repoRoot, 'registry', 'manifest.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).skills.find((s) => s.name === name && s.kind === 'outside') ?? null;
}

/**
 * The folder of an outside skill at its pin: fetched into a cache under the
 * system's temporary folder, and refused unless its hash is the registry's.
 * AI_CODER_EVAL_OUTSIDE_DIR (tests only) names a folder of stand-ins, used
 * unchecked, so the runner's tests need no network.
 */
export function outsideSkill(repoRoot, name, { cache = join(tmpdir(), 'ai-coder-eval-outside'), env = process.env } = {}) {
  if (env.AI_CODER_EVAL_OUTSIDE_DIR) return join(env.AI_CODER_EVAL_OUTSIDE_DIR, name);
  const entry = outsideEntry(repoRoot, name);
  if (!entry) return null;
  const dir = join(cache, `${name}-${entry.commit}`);
  if (!existsSync(join(dir, 'SKILL.md'))) {
    mkdirSync(cache, { recursive: true });
    const work = join(cache, `.fetch-${process.pid}-${Date.now()}`);
    mkdirSync(work);
    try {
      rmSync(dir, { recursive: true, force: true });
      renameSync(fetchAtPin(entry, work), dir);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  const hash = packHash(dir);
  if (entry.hash && hash !== entry.hash) throw new Error(`${name} at ${entry.commit} hashes ${hash}, the registry pins ${entry.hash}`);
  return dir;
}

/** Where a kit skill comes from: this repository's agents/skills, or the registry's outside list. */
export function kitSource(repoRoot, name, options) {
  const own = join(repoRoot, 'agents', 'skills', name);
  if (existsSync(join(own, 'SKILL.md'))) return own;
  const outside = outsideSkill(repoRoot, name, options);
  if (outside && existsSync(join(outside, 'SKILL.md'))) return outside;
  throw new Error(`the kit has no skill ${name}`);
}

export function installKit(repoRoot, dest, names, options) {
  for (const name of names) {
    const src = kitSource(repoRoot, name, options);
    const to = join(dest, '.claude', 'skills', name);
    cpSync(src, to, { recursive: true });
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
