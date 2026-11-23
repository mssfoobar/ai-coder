// A read-only view of a repository's tracked files. Reads git metadata and file
// contents only; runs no project command.
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve as resolvePath, sep } from 'node:path';
import { chosenRemote, remoteIdentity, rootCommitIdentity, UNKNOWN_REPOSITORY } from './repository.mjs';

export const MAX_READ_BYTES = 5 * 1024 * 1024;
const GIT_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--no-optional-locks'];

/**
 * An environment for git that cannot be steered by the assessed repository's
 * surroundings: no inherited GIT_* variables, no system or global config.
 */
function gitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' };
}

/**
 * Run git against `top`, spawned from a neutral directory with -C so no platform
 * looks up `git` in the assessed repository itself.
 */
function git(top, args, extraEnv = {}) {
  return execFileSync('git', ['-C', top, ...GIT_CONFIG, ...args], {
    cwd: tmpdir(), env: { ...gitEnv(), ...extraEnv }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Config that empties every filter driver the repository's own config defines.
 * `git status` runs a driver's clean command on any file whose stat data
 * changed, and the attributes choosing it can come from the tracked tree or
 * from `.git/info/attributes`, so the drivers themselves are switched off.
 * Passed as GIT_CONFIG_COUNT pairs, which need no quoting of driver names.
 */
function noFilterEnv(top) {
  let keys;
  try {
    keys = git(top, ['config', '-z', '--name-only', '--get-regexp', '^filter\\.']).split('\0').filter(Boolean);
  } catch (err) {
    if (err.status !== 1) throw err; // 1 means no filter key at all
    keys = [];
  }
  const drivers = new Set(keys.map((k) => k.slice('filter.'.length, k.lastIndexOf('.'))).filter(Boolean));
  const pairs = [...drivers].flatMap((d) => [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']].map(([key, value]) => [`filter.${d}.${key}`, value]));
  const env = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([key, value], i) => Object.assign(env, { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value }));
  return env;
}

/**
 * Whether the checkout holds full history, and why not when it does not. The
 * repository can make itself look shallow (a .git/shallow file), so the reason
 * is recorded in the report for a reader to see, not only acted on.
 */
function historyOf(top) {
  try {
    if (git(top, ['rev-parse', '--is-shallow-repository']).trim() === 'true') return { full: false, reason: 'shallow checkout' };
  } catch (err) {
    return { full: false, reason: `git error: ${String(err.stderr || err.message).trim().split('\n')[0]}` };
  }
  try {
    git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    return { full: true, reason: null };
  } catch {
    return { full: false, reason: 'no commit at HEAD' };
  }
}

/**
 * The commit the checkout is at, and whether its tracked files differ from it.
 * The helper reads the working tree, not the commit, so a report records both:
 * a revision alone would misdescribe an audit of uncommitted changes.
 */
function revisionOf(top) {
  let commit;
  try {
    commit = git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).trim() || null;
  } catch {
    return { commit: null, clean: null };
  }
  try {
    const status = git(top, ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'], noFilterEnv(top));
    return { commit, clean: status.trim() === '' };
  } catch {
    return { commit, clean: null };
  }
}

/**
 * The committer date of the commit at HEAD, as an ISO-8601 UTC time, or null
 * with no commit: it bounds the outcome signals' window (lib/outcomes.mjs).
 */
function committedAtOf(top, revision) {
  if (!revision.commit) return null;
  try {
    const iso = git(top, ['show', '-s', '--format=%cI', revision.commit]).trim();
    const time = Date.parse(iso);
    return Number.isNaN(time) ? null : new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
  } catch {
    return null;
  }
}

/** Each remote's first URL, as the repository's own config states it (no insteadOf rewriting). */
function remotesOf(top) {
  let out;
  try {
    out = git(top, ['config', '--no-includes', '-z', '--get-regexp', '^remote\\..*\\.url$']);
  } catch (err) {
    if (err.status === 1) return new Map(); // no remote at all
    throw err;
  }
  const remotes = new Map();
  for (const entry of out.split('\0').filter(Boolean)) {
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
function repositoryOf(top, history) {
  try {
    const url = chosenRemote(remotesOf(top));
    const byRemote = url === null ? null : remoteIdentity(url);
    if (byRemote) return byRemote;
    if (!history.full) return { ...UNKNOWN_REPOSITORY };
    const roots = git(top, ['rev-list', '--max-parents=0', 'HEAD']).split('\n').map((l) => l.trim()).filter(Boolean);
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
 * The repository's own .git/config is hostile input: `core.fsmonitor` names a
 * command git runs, so it is forced off. A tracked symlink is read only when it
 * resolves to another tracked file outside .git/, so a link cannot reach
 * ~/.ssh/id_rsa or an untracked .env. `read` returns null for anything it
 * cannot read; `readError` says why. `history.full` says whether the checkout
 * holds full git history; `revision` is the commit at HEAD and whether the
 * tracked files are clean against it, and `committedAt` that commit's committer date; `repository` is which repository it is.
 * `localPaths` is the checkout's absolute path as given and as resolved, and the
 * repository's top level and its realpath, paired with their path from the
 * checkout when it is a subdirectory: redaction makes each relative to the checkout.
 */
export function gitTree(root) {
  const top = realpathSync(root);
  const files = git(top, ['ls-files', '-z']).split('\0').filter(Boolean);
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
  const history = historyOf(top);
  // Above the checkout, the top level is `..` (or deeper): paths keep the checkout's frame.
  const topLevel = git(top, ['rev-parse', '--show-toplevel']).trim();
  const up = relative(top, realpathSync(topLevel)).split(sep).join('/');
  const localPaths = [...new Set([resolvePath(root), top])].concat([topLevel, realpathSync(topLevel)].map((p) => (up ? [p, up] : p)));
  const revision = revisionOf(top);
  return { files, read, resolve, readError: (path) => errors.get(path) ?? null, history, revision, committedAt: committedAtOf(top, revision), repository: repositoryOf(top, history), localPaths };
}
