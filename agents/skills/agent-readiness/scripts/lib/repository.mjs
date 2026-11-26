// Repository identity: which repository a report describes, so reports of two
// repositories in one output directory are never compared. Computed from git by
// gitTree, never stated by the assessor, and recomputed by validation.
//
//   basis "remote"      the origin remote's URL (else the only remote), normalised:
//                       no scheme, no credentials, no query, no trailing .git or /,
//                       null (so no remote basis) when the host is empty or not a host
//                       or an `@` is left after it (userinfo cut short),
//                       scp-style host:path as host/path, host lower-cased;
//                       null too for a local path, a file: URL, a remote
//                       helper (ext::) or any scheme but http(s), ssh and git,
//                       so a report never names the assessor's filesystem.
//                       id = sha256 of that normalised form.
//   basis "root-commit" no usable remote: id = sha256 of the sorted root commits.
//   basis "unknown"     neither (a shallow checkout or no commit): id null.
import { createHash } from 'node:crypto';
import { redactSecrets } from './redact.mjs';

export const BASES = Object.freeze(['remote', 'root-commit', 'unknown']);
export const UNKNOWN_REPOSITORY = Object.freeze({ id: null, basis: 'unknown', remote: null });

const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

// A host, optionally with a port: a name or a bracketed IPv6 address, never
// empty (`ssh:///abs/path` names a local path, not a host).
const HOST = /^(?:[a-z0-9_.~-]+|\[[0-9a-f:.]+\])(?::\d*)?$/i;
// The transports a remote names a forge by; every other scheme (file, ftp,
// rsync, a helper's) is not a usable remote.
const REMOTE_SCHEMES = new Set(['http', 'https', 'ssh', 'git']);
const noQuery = (path) => path.replace(/[?#].*$/s, '');

/** A `file:` URL, a remote helper (`<transport>::`) or another scheme: not a forge's remote. */
function notARemote(url) {
  if (/^[a-z][a-z0-9+.-]*::/i.test(url) || /^file:/i.test(url)) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
  return Boolean(scheme) && !REMOTE_SCHEMES.has(scheme[1].toLowerCase());
}

/**
 * A remote URL in a form that names the repository and nothing else: no
 * scheme, no user, password or token, no query or fragment, no trailing `.git`
 * or `/`. `git@host:org/repo` and `https://host/org/repo` normalise alike. A
 * port is kept. Null when nothing is left, when what should be the host is
 * not one, or when an `@` is left after the host or in a bare path: then the
 * userinfo held an unencoded `/` (or the URL is malformed some other way), and
 * the part of it before the `/` may still read as a host, a port or a path. A
 * forge's repository path holds no `@`, so failing closed loses no real
 * remote, and no part of a credential survives as the host or the path.
 */
export function normaliseRemote(url) {
  let s = String(url ?? '').trim();
  if (!s || notARemote(s)) return null;
  let host = null;
  let path;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(s);
  if (scheme) {
    // Userinfo is removed before the query and fragment, and runs to the last
    // `@` of the authority, so a password holding `#`, `?` or `@` goes whole.
    // An `@` after the authority (in the path, query or fragment) means the
    // userinfo held a `/`: fail closed.
    s = s.slice(scheme[0].length);
    const slash = s.indexOf('/');
    if (slash >= 0 && s.includes('@', slash)) return null;
    const authority = slash < 0 ? s : s.slice(0, slash);
    host = noQuery(authority.slice(authority.lastIndexOf('@') + 1)).toLowerCase();
    if (!HOST.test(host)) return null;
    path = slash < 0 ? '' : noQuery(s.slice(slash));
  } else {
    // scp-like: [user@]host:path, the user running to the last `@` before the
    // host. A one-letter "host" is a Windows drive, not a host. An `@` left in
    // the path, or in a path with no host, is a user cut short: fail closed.
    // Anything else is a local path (absolute, relative or a Windows drive): no remote.
    // As git decides it, a `/` before the first `:` makes the URL a local path,
    // whatever `@` it holds.
    const scp = /^(?![^:]*\/)(?:.*@)?([^:/@?#\\]{2,}):(?!\/\/)(.*)$/s.exec(s);
    if (!scp || scp[2].includes('@')) return null;
    host = scp[1].toLowerCase();
    path = `/${noQuery(scp[2]).replace(/^\/+/, '')}`;
  }
  path = path.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const out = host ? `${host}${path}` : path;
  return out || null;
}

/** The identity of a repository from its remote URL. Null when the URL normalises to nothing. */
export function remoteIdentity(url) {
  const normalised = normaliseRemote(url);
  return normalised ? { id: sha(normalised), basis: 'remote', remote: redactSecrets(normalised) } : null;
}

/** The identity of a repository from its root commits (any order). */
export function rootCommitIdentity(roots) {
  return { id: sha([...roots].sort().join('\n')), basis: 'root-commit', remote: null };
}

/**
 * The remote a repository is known by: `origin`, else the only remote. With
 * several remotes and none named origin, none is chosen. `remotes` maps a
 * remote's name to its first URL.
 */
export function chosenRemote(remotes) {
  if (remotes.has('origin')) return remotes.get('origin');
  return remotes.size === 1 ? [...remotes.values()][0] : null;
}
