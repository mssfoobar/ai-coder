// A read-only view of a repository's tracked files. Reads git metadata and file
// contents only; runs no project command.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, relative, resolve as resolvePath, sep } from 'node:path';
import { chosenRemote, remoteIdentity, rootCommitIdentity, UNKNOWN_REPOSITORY } from './repository.mjs';
import { readRepository } from './safe-git.mjs';

export const MAX_READ_BYTES = 5 * 1024 * 1024;

/**
 * Whether the checkout holds full history, and why not when it does not. The
 * repository can make itself look shallow (a .git/shallow file), so the reason
 * is recorded in the report for a reader to see, not only acted on.
 */
function historyOf(repo) {
  if (repo.shallow) return { full: false, reason: 'shallow checkout' };
  return repo.head ? { full: true, reason: null } : { full: false, reason: 'no commit at HEAD' };
}

/**
 * The commit the checkout is at, and whether its tracked files differ from it.
 * The helper reads the working tree, not the commit, so a report records both:
 * a revision alone would misdescribe an audit of uncommitted changes. No filter
 * driver runs for the comparison: the repository's config, where a driver would
 * be defined, is never loaded (lib/safe-git.mjs).
 */
function revisionOf(repo) {
  if (!repo.head) return { commit: null, clean: null };
  const status = repo.git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'], { allowFail: true });
  return { commit: repo.head, clean: status.status === 0 ? status.stdout === '' : null };
}

/**
 * The committer date of the commit at HEAD, as an ISO-8601 UTC time, or null
 * with no commit: it bounds the outcome signals' window (lib/outcomes.mjs).
 * Read from the commit object itself, which asks nothing of git's config.
 */
function committedAtOf(repo) {
  if (!repo.head) return null;
  try {
    const header = repo.git(['cat-file', 'commit', repo.head]).stdout.split('\n\n')[0];
    const seconds = /^committer .*> (\d{1,12}) [+-]\d{4}$/m.exec(header)?.[1];
    return seconds === undefined ? null : new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  } catch {
    return null;
  }
}

/** Each remote's first URL, as the repository's own config states it (no insteadOf rewriting). */
function remotesOf(repo) {
  const listed = repo.config(['--no-includes', '-z', '--get-regexp', '^remote\\..*\\.url$'], { allowFail: true });
  if (listed.status === 1) return new Map(); // no remote at all
  if (listed.status !== 0) throw new Error(listed.stderr);
  const remotes = new Map();
  for (const entry of listed.stdout.split('\0').filter(Boolean)) {
    const nl = entry.indexOf('\n');
    const key = nl < 0 ? entry : entry.slice(0, nl);
    const name = key.slice('remote.'.length, -'.url'.length);
    if (!remotes.has(name)) remotes.set(name, nl < 0 ? '' : entry.slice(nl + 1));
  }
  return remotes;
}

/**
 * Which repository this is (lib/repository.mjs): its remote, else its root
 * commits on a full clone, else unknown. A shallow clone's boundary commits look
 * like roots, so they are never used.
 */
function repositoryOf(repo, history) {
  try {
    const url = chosenRemote(remotesOf(repo));
    const byRemote = url === null ? null : remoteIdentity(url);
    if (byRemote) return byRemote;
    if (!history.full) return { ...UNKNOWN_REPOSITORY };
    const roots = repo.git(['rev-list', '--max-parents=0', repo.head]).stdout.split('\n').map((l) => l.trim()).filter(Boolean);
    return roots.length ? rootCommitIdentity(roots) : { ...UNKNOWN_REPOSITORY };
  } catch {
    return { ...UNKNOWN_REPOSITORY };
  }
}

/**
 * Read a regular file through one descriptor, so nothing can change between the
 * check and the read. O_NONBLOCK matters: opening a FIFO for reading otherwise
 * blocks until a writer appears, before the type can be checked.
 */
function readBounded(real) {
  const fd = openSync(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { error: 'not a regular file' };
    if (stat.size > MAX_READ_BYTES) return { error: `larger than ${MAX_READ_BYTES} bytes` };
    // Sized from fstat plus one byte, and read until end of file, so a file that
    // grew after the check is caught and a short read cannot truncate it.
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES) + 1);
    let length = 0;
    for (let n; length < buffer.length && (n = readSync(fd, buffer, length, buffer.length - length, length)) > 0;) length += n;
    if (length > stat.size || length > MAX_READ_BYTES) return { error: `larger than ${MAX_READ_BYTES} bytes, or grew while being read` };
    return { text: buffer.subarray(0, length).toString('utf8') };
  } finally {
    closeSync(fd);
  }
}

/**
 * Tracked files of the repository at `root`, and a reader for their contents.
 *
 * The repository's own .git is hostile input: its config, hooks and attributes
 * can each name a program for git to run, so git never loads them
 * (lib/safe-git.mjs). A tracked symlink is read only when it resolves to another
 * tracked file outside .git/, so a link cannot reach ~/.ssh/id_rsa or an
 * untracked .env. `read` returns null for anything it cannot read; `readError`
 * says why. `history.full` says whether the checkout holds full git history;
 * `revision` is the commit at HEAD and whether the tracked files are clean
 * against it, and `committedAt` that commit's committer date; `repository` is
 * which repository it is.
 * `localPaths` is the checkout's absolute path as given and as resolved, and the
 * repository's top level and its realpath, paired with their path from the
 * checkout when it is a subdirectory: redaction makes each relative to the checkout.
 */
export function gitTree(root) {
  return readRepository(root, { userConfig: false }, (repo) => treeOf(root, repo));
}

function treeOf(root, repo) {
  const { top } = repo;
  // As bytes, untrimmed: a tracked name may start or end with a space.
  const files = repo.git(['ls-files', '-z'], { bytes: true }).stdout.toString('utf8').split('\0').filter(Boolean);
  const tracked = new Set(files);
  const errors = new Map();
  /** The tracked path a tracked path resolves to, following symlinks; null when it leaves the tracked files. */
  const resolve = (path) => {
    if (!tracked.has(path)) return null;
    try {
      const rel = relative(top, realpathSync(join(top, path))).split(sep).join('/');
      if (rel === '..' || rel.startsWith('../') || rel === '.git' || rel.startsWith('.git/') || !tracked.has(rel)) return null;
      return rel;
    } catch {
      return null;
    }
  };
  const read = (path) => {
    if (!tracked.has(path)) return null;
    const rel = resolve(path);
    if (rel === null) {
      errors.set(path, 'resolves outside the tracked files');
      return null;
    }
    try {
      const { text, error } = readBounded(join(top, rel));
      if (error) errors.set(path, error);
      return error ? null : text;
    } catch (err) {
      errors.set(path, err.code ?? 'unreadable');
      return null;
    }
  };
  const history = historyOf(repo);
  // Above the checkout, the top level is `..` (or deeper): paths keep the checkout's frame.
  const { topLevel } = repo;
  const up = relative(top, realpathSync(topLevel)).split(sep).join('/');
  const localPaths = [...new Set([resolvePath(root), top])].concat([topLevel, realpathSync(topLevel)].map((p) => (up ? [p, up] : p)));
  const revision = revisionOf(repo);
  return { files, read, resolve, readError: (path) => errors.get(path) ?? null, history, revision, committedAt: committedAtOf(repo), repository: repositoryOf(repo, history), localPaths };
}

/**
 * A file as the commit at HEAD holds it, not as the working tree or the index
 * do: `{ text }`, `{ error }` when it is there but cannot be read as a file,
 * or null when the commit does not hold it (or there is no commit). `path` is
 * from `root`. Read through lib/safe-git.mjs, so nothing the repository's
 * config names runs.
 */
export function readCommitted(root, path) {
  return readRepository(root, { userConfig: false }, (repo) => {
    if (!repo.head) return null;
    const listed = repo.git(['ls-tree', '-z', '--long', repo.head, '--', path], { allowFail: true });
    if (listed.status !== 0 || listed.stdout === '') return null;
    const [mode, type, , size] = listed.stdout.split('\t')[0].trim().split(/\s+/);
    if (type !== 'blob' || mode === '120000') return { error: 'not a regular file in the commit' };
    if (Number(size) > MAX_READ_BYTES) return { error: `larger than ${MAX_READ_BYTES} bytes` };
    return { text: repo.git(['cat-file', 'blob', `${repo.head}:./${path}`], { bytes: true }).stdout.toString('utf8') };
  });
}
