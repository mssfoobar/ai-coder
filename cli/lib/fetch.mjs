// Fetch exactly one commit from a git address, and return the skill folder or
// the pack file at a path inside it.
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { skillFiles } from './hash.mjs';
import { isGitName, isInsidePath, ROOT } from './manifest.mjs';
import { runGit, runGitBytes } from './git.mjs';

// The fetch may need the user's credential helpers; nothing after it may run
// their filters (git-lfs and others) on untrusted content.
const noUserConfig = () => ({ ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

// The repository at `entry.commit`, in a fresh folder under `workDir`, checked
// out. A skill at the repository root is read from the commit's objects
// instead, so it gets no checkout.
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
  if (entry.path !== ROOT) runGit(['-C', repo, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', entry.commit], { env: noUserConfig() });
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
// exactly the listed files, each written from its blob at the commit. Nothing
// is read from a checkout, so a disk that ignores case, and a .gitattributes
// that converts line endings or encodings, cannot change what is taken. The
// hash, the scan and every copy then see those files and nothing else.
function takeFiles(repo, entry, workDir) {
  const dir = realpathSync(mkdtempSync(join(workDir, `${entry.name}-files-`)));
  const env = { ...noUserConfig(), GIT_LITERAL_PATHSPECS: '1' };
  for (const file of entry.files) {
    if (!isInsidePath(file) || file.split('/').some(isGitName)) throw new Error(`${entry.name}: listed file ${JSON.stringify(file)} must be a path inside the repository, outside any .git folder`);
    const refuse = (what) => new Error(`${entry.name}: listed file ${file} ${what} at ${entry.commit}`);
    // Read as latin1, one character per byte, so the path compares byte for byte.
    // On macOS git recomposes a path argument unless told not to; the listed
    // spelling is the one to look up.
    const records = runGitBytes(['-C', repo, '-c', 'core.precomposeUnicode=false', 'ls-tree', '-z', '--full-tree', entry.commit, '--', file], { env }).toString('latin1').split('\0').filter(Boolean);
    const tab = records.length === 1 ? records[0].indexOf('\t') : -1;
    if (tab === -1 || records[0].slice(tab + 1) !== Buffer.from(file, 'utf8').toString('latin1')) throw refuse('does not exist');
    const [mode, , object] = records[0].slice(0, tab).split(' ');
    if (mode === '120000') throw refuse('is a symbolic link');
    if (mode === '160000') throw refuse('is a submodule');
    if (mode !== '100644' && mode !== '100755') throw refuse('is not a regular file');
    // A tree may name a tag where a blob belongs, and `cat-file blob` would
    // follow the tag to its target.
    if (runGit(['-C', repo, 'cat-file', '-t', object], { env, allowFail: true }).stdout !== 'blob') throw refuse('is not a regular file');
    const to = join(dir, file);
    try {
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, runGitBytes(['-C', repo, 'cat-file', 'blob', object], { env }));
    } catch (error) {
      if (!error.code) throw error;
      throw new Error(`${entry.name}: listed file ${file} cannot be written beside the other listed files (${error.code}): two of them may be one name on this disk`);
    }
    if (mode === '100755') chmodSync(to, 0o755);
  }
  // On a disk that ignores case or Unicode form, two listed names can land as one.
  const taken = new Set(skillFiles(dir).map((f) => f.name));
  const differences = [
    ...entry.files.filter((f) => !taken.has(f)).map((f) => `${f} is missing`),
    ...[...taken].filter((f) => !entry.files.includes(f)).map((f) => `${f} is not listed`),
  ];
  if (differences.length) throw new Error(`${entry.name}: the taken files differ from files on this disk (two listed names may be one name here): ${differences.join('; ')}`);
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
