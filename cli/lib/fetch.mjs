// Fetch exactly one commit from a git address, and return the skill folder or
// the pack file at a path inside it.
import { lstatSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isInsidePath } from './manifest.mjs';
import { runGit } from './git.mjs';

// The repository checked out at `entry.commit`, in a fresh folder under `workDir`.
export function fetchRepo(entry, workDir) {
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
  return repo;
}

// The path inside the fetched repository, refused when any part of it is a link.
function inside(repo, entry, what) {
  const target = join(repo, entry.path);
  let real;
  try {
    real = realpathSync(target);
  } catch {
    throw new Error(`${entry.name}: path ${entry.path} is not a ${what} at ${entry.commit}`);
  }
  if (real !== target) throw new Error(`${entry.name}: path ${entry.path} is reached through a symlink`);
  return target;
}

export function fetchAtPin(entry, workDir) {
  const dir = inside(fetchRepo(entry, workDir), entry, 'folder');
  if (!statSync(dir).isDirectory()) throw new Error(`${entry.name}: path ${entry.path} is not a folder at ${entry.commit}`);
  return dir;
}

// A pack file at a pin: a regular file, never a link.
export function fetchFileAtPin(entry, workDir) {
  const file = inside(fetchRepo(entry, workDir), entry, 'file');
  if (!lstatSync(file).isFile()) throw new Error(`${entry.name}: path ${entry.path} is not a file at ${entry.commit}`);
  return file;
}
