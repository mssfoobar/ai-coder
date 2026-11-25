// Fetch exactly one commit from one entry's address and return the skill folder.
import { mkdtempSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isInsidePath } from './manifest.mjs';
import { runGit } from './git.mjs';

export function fetchAtPin(entry, workDir) {
  if (typeof entry.source !== 'string' || entry.source.startsWith('-')) throw new Error(`${entry.name}: source must be a git address`);
  if (!isInsidePath(entry.path)) throw new Error(`${entry.name}: path must stay inside the repository`);
  const repo = realpathSync(mkdtempSync(join(workDir, `${entry.name}-`)));
  runGit(['init', '-q', repo]);
  const fetched = runGit(
    ['-C', repo, 'fetch', '-q', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', entry.source, entry.commit],
    { allowFail: true },
  );
  if (fetched.status !== 0) throw new Error(`cannot fetch ${entry.name} at ${entry.commit} from ${entry.source}: ${fetched.stderr}`);
  const got = runGit(['-C', repo, 'rev-parse', 'FETCH_HEAD^{commit}']).stdout;
  if (got !== entry.commit) throw new Error(`${entry.name}: fetched ${got}, expected ${entry.commit}`);
  // The fetch may need the user's credential helpers; the checkout must not run
  // their filters (git-lfs and others) on untrusted content.
  const noUserConfig = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  runGit(['-C', repo, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', entry.commit], { env: noUserConfig });
  const dir = join(repo, entry.path);
  let real;
  try {
    real = realpathSync(dir);
  } catch {
    throw new Error(`${entry.name}: path ${entry.path} is not a folder at ${entry.commit}`);
  }
  if (real !== dir) throw new Error(`${entry.name}: path ${entry.path} is reached through a symlink`);
  if (!statSync(dir).isDirectory()) throw new Error(`${entry.name}: path ${entry.path} is not a folder at ${entry.commit}`);
  return dir;
}
