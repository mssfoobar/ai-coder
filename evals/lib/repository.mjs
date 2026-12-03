// A real repository as a case's checkout, in place of a built sample: cloned
// at a pinned commit, on its own branch, with no remote left, so the agent
// sees the history and the files a team has and cannot push anywhere.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { git as guarded } from '../../cli/lib/safe-git.mjs';
import { skillHash } from './checks.mjs';
import { git } from './git.mjs';

/**
 * Where to clone from. A case names a real repository by a short name only,
 * since no office name goes into a case (see "Samples" in the README):
 * AI_CODER_EVAL_REPOSITORIES names a folder on the maintainer's machine that
 * holds a clone, or a link to one, under that name. A case may give a `url`
 * instead, for a repository whose name can be public.
 */
export function repositorySource(source, env = process.env) {
  if (env.AI_CODER_EVAL_REPOSITORIES) return join(env.AI_CODER_EVAL_REPOSITORIES, source.name);
  if (source.url) return source.url;
  throw new Error(`set AI_CODER_EVAL_REPOSITORIES to a folder that holds a clone of the repository named ${source.name}`);
}

/**
 * Clone `source` ({ name, commit, branch, url? }) into `dest`, a folder that
 * must not exist yet, and return its head. The clone runs with the
 * developer's own git config, for their sign-in to a forge; nothing after it
 * does. Throws when the pinned commit is not there.
 */
export function cloneRepository(source, dest, { env = process.env } = {}) {
  if (existsSync(dest)) throw new Error(`${dest} exists; a repository is cloned into a new folder`);
  if (!/^[0-9a-f]{40}$/.test(source.commit ?? '')) throw new Error(`${source.name}: the case pins no full commit id`);
  mkdirSync(dirname(dest), { recursive: true });
  guarded(['clone', '--quiet', '--no-checkout', repositorySource(source, env), dest], { dir: dirname(dest), env: { ...env, GIT_TERMINAL_PROMPT: '0' }, userConfig: true });
  git(dest, ['checkout', '--quiet', '-B', source.branch ?? 'main', source.commit]);
  git(dest, ['remote', 'remove', 'origin']);
  const head = git(dest, ['rev-parse', 'HEAD']);
  if (head !== source.commit) throw new Error(`${source.name} checked out ${head}, but the case pins ${source.commit}`);
  return head;
}

/**
 * The kit skills a checkout already ships in .claude/skills (the kit's own
 * repository does). One the same as the kit under test is used as it is: a
 * copy over it would change tracked files. One that differs stops the run,
 * since the result would not be the kit's: pin a commit that ships it.
 */
export function shippedSkills(repoRoot, repo, names) {
  const shipped = names.filter((n) => existsSync(join(repo, '.claude', 'skills', n)));
  for (const n of shipped) {
    if (skillHash(join(repo, '.claude', 'skills', n)) !== skillHash(join(repoRoot, 'agents', 'skills', n))) {
      throw new Error(`the repository ships its own ${n}, which differs from the kit under test; pin a commit that ships this kit`);
    }
  }
  return shipped;
}

// The project settings Claude Code loads in a run (--setting-sources project,local).
const SETTINGS = [join('.claude', 'settings.json'), join('.claude', 'settings.local.json')];
// What a run lets those files hold: tool permissions, which only allow or deny.
// Anything else (hooks, plugins and marketplaces, a helper that prints an API
// key, a status line, environment variables) can run a command or load code.
const SETTINGS_KEYS = new Set(['$schema', 'permissions']);
// Folders whose Markdown files Claude Code loads and whose front matter may declare hooks.
const FRONT_MATTER_DIRS = [join('.claude', 'skills'), join('.claude', 'agents'), join('.claude', 'commands')];
// A key named hooks at any depth of the front matter, in block or flow style, quoted or not, any case.
// Broader than YAML needs: a false match only refuses a repository, which is the safe side.
const HOOKS_KEY = /(?:^|[\s{,\-?])["']?hooks["']?\s*:/im;

/**
 * The Markdown files under `dir`, following links that stay inside the
 * repository and refusing one that leaves it, since Claude Code follows it.
 */
function markdownUnder(repo, dir, seen = new Set()) {
  if (!existsSync(dir)) return [];
  const real = realpathSync(dir);
  if (real !== repo && !real.startsWith(`${repo}${sep}`)) throw new Error(`${relative(repo, dir)} links outside the repository; the runner does not run such a repository`);
  if (seen.has(real)) return [];
  seen.add(real);
  const found = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, d.name);
    const target = d.isSymbolicLink() ? realpathSync(path) : path;
    if (d.isSymbolicLink() && target !== repo && !target.startsWith(`${repo}${sep}`)) throw new Error(`${relative(repo, path)} links outside the repository; the runner does not run such a repository`);
    if (statSync(path).isDirectory()) found.push(...markdownUnder(repo, path, seen));
    else if (d.name.toLowerCase().endsWith('.md')) found.push(path);
  }
  return found;
}

/** A Markdown file's front matter: the block between its first two `---` lines, after any BOM. */
function frontMatter(text) {
  return /^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
}

/**
 * Refuse a checkout whose committed Claude Code settings hold more than tool
 * permissions, or whose skills, agents or commands declare hooks in their
 * front matter, or which links from there to outside the repository:
 * a run loads them, and they could run the repository's own command on the
 * maintainer's machine. Permissions are left as the team has them.
 */
export function refuseHooks(repo) {
  for (const f of SETTINGS) {
    if (!existsSync(join(repo, f))) continue;
    let settings;
    try {
      settings = JSON.parse(readFileSync(join(repo, f), 'utf8'));
    } catch {
      throw new Error(`${f} in the repository is not valid JSON, so it cannot be checked`);
    }
    const extra = Object.keys(settings ?? {}).filter((k) => !SETTINGS_KEYS.has(k));
    if (extra.length) throw new Error(`${f} in the repository sets ${extra.join(', ')}, which a run would load on this machine; the runner runs a repository whose settings hold only permissions`);
  }
  const root = realpathSync(repo);
  for (const d of FRONT_MATTER_DIRS) {
    for (const file of markdownUnder(root, join(root, d))) {
      if (HOOKS_KEY.test(frontMatter(readFileSync(file, 'utf8')))) throw new Error(`${relative(root, file)} declares hooks in its front matter, which a run would execute on this machine; the runner does not run such a repository`);
    }
  }
}
