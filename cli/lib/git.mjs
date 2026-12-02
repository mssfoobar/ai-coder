// Running git. Every call goes through the kit's one guarded runner
// (lib/safe-git.mjs, which says what it guards against and how): a clean environment, no hook, no `ext` transport, no
// submodule recursion, and every fetched object checked. A repository that
// arrived from somewhere else is read with `readRepository`, never `runGit`.
import { git } from './safe-git.mjs';
import { NAME } from './name.mjs';

export { readRepository, unknownLocalConfig } from './safe-git.mjs';

// `cwd` is the folder git runs in. Returns { status, stdout, stderr }, trimmed.
export function runGit(args, { cwd, env = process.env, allowFail = false } = {}) {
  return git(args, { dir: cwd, env, allowFail });
}

// The same, but stdout comes back as the raw bytes git wrote, never decoded or
// trimmed: a blob's content, or a list of paths that need not be UTF-8.
export function runGitBytes(args, { cwd, env = process.env } = {}) {
  return git(args, { dir: cwd, env, bytes: true }).stdout;
}

// A fixed identity and date, so the same inputs make the same commit.
export const FIXED_COMMIT_ENV = {
  GIT_AUTHOR_NAME: `${NAME} bundler`, GIT_AUTHOR_EMAIL: 'bundler@localhost',
  GIT_COMMITTER_NAME: `${NAME} bundler`, GIT_COMMITTER_EMAIL: 'bundler@localhost',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
};
