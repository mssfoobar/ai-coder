// git for the runner: no global or system config, and no GIT_* variable from
// the caller, so a sample builds the same commits on every machine.
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

export function gitEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', ...extra };
}

export function git(repo, args, extra = {}) {
  return execFileSync('git', ['-C', repo, ...args], { cwd: tmpdir(), env: gitEnv(extra), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Whether `path` is in the tree of `rev` (a tracked, committed file). */
export function committed(repo, path, rev = 'HEAD') {
  try {
    return git(repo, ['ls-tree', '--name-only', rev, '--', path]) === path;
  } catch {
    return false;
  }
}
