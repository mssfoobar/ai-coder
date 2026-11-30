// The kit under test: its skills copied into a sample the way the README
// installs them (into .claude/skills, without their tests), and the version
// a result is filed under.
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';

export function installKit(repoRoot, dest, names) {
  for (const name of names) {
    const src = join(repoRoot, 'agents', 'skills', name);
    if (!existsSync(join(src, 'SKILL.md'))) throw new Error(`the kit has no skill ${name}`);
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
 * skills differ from it, since then the result is not that commit's.
 */
export function kitVersion(repoRoot, names) {
  const commit = git(repoRoot, ['rev-parse', 'HEAD']);
  const dirty = git(repoRoot, ['status', '--porcelain', '--', 'agents/skills']) !== '';
  const skills = Object.fromEntries(names.map((n) => [n, skillVersion(join(repoRoot, 'agents', 'skills', n))]));
  return { id: `${commit.slice(0, 7)}${dirty ? '-dirty' : ''}`, commit, dirty, skills };
}
