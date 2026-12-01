// Fetch exactly one commit from a git address, and return the skill folder or
// the pack file at a path inside it.
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isInsidePath, ROOT } from './manifest.mjs';
import { runGit } from './git.mjs';

// The repository checked out at `entry.commit`, in a fresh folder under `workDir`.
export function fetchRepo(entry, workDir) {
  if (typeof entry.source !== 'string' || entry.source.startsWith('-')) throw new Error(`${entry.name}: source must be a git address`);
  if (entry.path === ROOT && !Array.isArray(entry.files)) throw new Error(`${entry.name}: path "." (the repository root) needs files, the list of files the skill takes from it`);
  if (entry.path !== ROOT && !isInsidePath(entry.path)) throw new Error(`${entry.name}: path must stay inside the repository`);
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

// A skill at its repository's root: a fresh folder under `workDir` holding
// exactly the listed files, copied from the checkout as they are, so the hash,
// the scan and every copy see those files and nothing else. A listed file must
// be a regular file at the commit, reached through no link.
function takeFiles(repo, entry, workDir) {
  const dir = realpathSync(mkdtempSync(join(workDir, `${entry.name}-files-`)));
  for (const file of entry.files) {
    if (!isInsidePath(file)) throw new Error(`${entry.name}: listed file ${JSON.stringify(file)} must be a path inside the repository`);
    const refuse = (what) => new Error(`${entry.name}: listed file ${file} ${what} at ${entry.commit}`);
    const from = join(repo, file);
    let folder;
    try {
      folder = realpathSync(dirname(from));
    } catch {
      throw refuse('does not exist');
    }
    if (folder !== dirname(from)) throw refuse('is reached through a symlink');
    const kind = lstatSync(from, { throwIfNoEntry: false });
    if (!kind) throw refuse('does not exist');
    if (kind.isSymbolicLink()) throw refuse('is reached through a symlink');
    if (!kind.isFile()) throw refuse('is not a regular file');
    const to = join(dir, file);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
    if (kind.mode & 0o111) chmodSync(to, 0o755);
  }
  return dir;
}

export function fetchAtPin(entry, workDir) {
  if (entry.path === ROOT) return takeFiles(fetchRepo(entry, workDir), entry, workDir);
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
