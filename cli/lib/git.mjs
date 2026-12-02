// Running git. Every call refuses the `ext` transport, never recurses into
// submodules and runs no repository hooks.
import { spawnSync } from 'node:child_process';
import { NAME } from './name.mjs';

const SAFE = ['-c', 'protocol.ext.allow=never', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];

export function runGit(args, { cwd, env = process.env, allowFail = false } = {}) {
  const run = spawnSync('git', [...SAFE, ...args], { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.error) throw new Error(`git: ${run.error.message}`);
  if (run.status !== 0 && !allowFail) {
    throw new Error(`git ${args[0]} failed (exit ${run.status}): ${(run.stderr || run.stdout).trim()}`);
  }
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

// The same, but stdout comes back as the raw bytes git wrote, never decoded or
// trimmed: a blob's content, or a list of paths that need not be UTF-8.
export function runGitBytes(args, { cwd, env = process.env } = {}) {
  const run = spawnSync('git', [...SAFE, ...args], { cwd, env, maxBuffer: 256 * 1024 * 1024 });
  if (run.error) throw new Error(`git: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`git ${args[0]} failed (exit ${run.status}): ${run.stderr.toString('utf8').trim()}`);
  return run.stdout;
}

// A fixed identity and date, so the same inputs make the same commit.
export const FIXED_COMMIT_ENV = {
  GIT_AUTHOR_NAME: `${NAME} bundler`, GIT_AUTHOR_EMAIL: 'bundler@localhost',
  GIT_COMMITTER_NAME: `${NAME} bundler`, GIT_COMMITTER_EMAIL: 'bundler@localhost',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
};
