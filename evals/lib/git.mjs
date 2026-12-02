// git for the runner, through the kit's one guarded runner: no global or system
// config, and no GIT_* variable from the caller that picks a repository, so a
// sample builds the same commits on every machine. No hook runs: a repository
// here may be one an agent under test has just worked in.
import { git as guarded, gitEnv as cleanEnv } from '../../cli/lib/safe-git.mjs';

export function gitEnv(extra = {}) {
  return { ...cleanEnv(process.env, { userConfig: false }), GIT_TERMINAL_PROMPT: '0', ...extra };
}

/** Run git in `repo`; trimmed text out, or the raw bytes with `bytes`. */
export function git(repo, args, extra = {}, { bytes = false } = {}) {
  return guarded(args, { dir: repo, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra }, userConfig: false, bytes }).stdout;
}

/** A file's content at a commit, read from the object: no diff or text-conversion driver is asked. */
export const blob = (repo, rev, path, opts) => git(repo, ['cat-file', 'blob', `${rev}:${path}`], {}, opts);

/** Whether `path` is in the tree of `rev` (a tracked, committed file). */
export function committed(repo, path, rev = 'HEAD') {
  try {
    return git(repo, ['ls-tree', '--name-only', rev, '--', path]) === path;
  } catch {
    return false;
  }
}
