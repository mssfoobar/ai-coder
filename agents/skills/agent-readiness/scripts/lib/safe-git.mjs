// Running git on folders nobody has vetted. Every git call in this kit goes
// through this file: the skill's tree reader, the `aikit` CLI and the evals
// runner. It lives twice, the same byte for byte: in the agent-readiness skill
// (agents/skills/agent-readiness/scripts/lib), because a skill is one folder
// that works on its own, and in cli/lib, because the CLI runs from its folder
// alone. cli/tests/git-trust.test.mjs fails when the two differ.
//
// The threat. A folder can arrive whole, with its `.git` inside: a zip, a
// copied folder, a shared drive. (A clone is different: it never carries the
// other side's `.git/config` or hooks.) Whoever made the folder controls
// everything in it: `.git/config` and what it includes, `.git/hooks`,
// `.git/info/attributes`, the index, the objects and refs, and every tracked
// file (`.gitattributes`, `.gitmodules`). Git treats its own `.git/config` as
// trusted: many settings there name a program that git runs (`core.fsmonitor`,
// `gpg.program` with `log.showSignature`, a `filter` or `textconv` driver, a
// promisor remote's `uploadpack`, hooks, and more with each git release).
//
// What must hold. Assessing a folder, or installing into one, never runs a
// program the folder supplies. The developer's own settings (their global git
// config, their credential helper) are trusted; the folder's are not.
//
// How. A list of dangerous settings to switch off would always be one setting
// behind. So nothing that reads objects or the working tree runs against the
// folder's `.git` at all:
//
// - `readRepository` makes an empty git directory of its own, with a config
//   this file writes, and points git at the folder's objects, index and
//   working tree through the environment. The folder's config, hooks and
//   `.git/info/attributes` are never loaded, whatever they say. A few settings
//   that only describe the disk (`core.filemode` and the like) are copied
//   across, each checked to be a plain word.
// - Only `rev-parse` and `config` run against the folder's own `.git`, to find
//   where things are. They read no object and no index, so nothing in the
//   config that names a program is reached. They still run with every guard
//   below, and with every transport refused.
// - `git` is the runner for a repository this kit made itself, or the
//   developer's own. It cleans the environment and switches off hooks, the
//   file-system monitor, the `ext` transport and signature checks, and checks
//   every fetched object.
// - `unknownLocalConfig` lists what a `.git/config` sets beyond a plain new
//   repository's settings, for a caller that has to write into a `.git` it
//   did not make.
//
// What is left. git still parses the folder's objects and index, as it does
// for any clone. A fetch from a local folder runs `git upload-pack` there,
// which git itself documents as safe against the served repository's config
// and hooks (git-upload-pack(1), SECURITY). That step leans on git 2.45.1 or
// later, where upload-pack fetches no missing object on demand; nothing here
// checks the git version. Reading a folder does not lean on it: there every
// transport is refused by name, which every git honours.
import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const MAX_BUFFER = 256 * 1024 * 1024;
const NULL_FILE = process.platform === 'win32' ? 'NUL' : '/dev/null';

// The only GIT_* variables a caller's environment may pass on: where the
// developer's own config is, who they are, and how they reach and sign in to a
// server. Everything else is dropped, above all the ones that say which
// repository to use (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE,
// GIT_OBJECT_DIRECTORY, GIT_COMMON_DIR, GIT_NAMESPACE) and GIT_EXEC_PATH.
const USER_CONFIG = /^GIT_CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|KEY_\d+|VALUE_\d+)$/;
const KEPT = [
  USER_CONFIG,
  /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)$/,
  /^GIT_(ASKPASS|TERMINAL_PROMPT|SSH|SSH_COMMAND|SSH_VARIANT|PROXY_COMMAND|ALLOW_PROTOCOL|LITERAL_PATHSPECS|CEILING_DIRECTORIES|CURL_VERBOSE)$/,
  /^GIT_(SSL|HTTP|TRACE|TRACE2)(_[A-Z0-9_]+)?$/,
];

/**
 * The environment git runs with. `userConfig: false` also drops the
 * developer's own config (system, global and GIT_CONFIG_* pairs), for a run
 * that must give the same answer on every machine.
 */
export function gitEnv(env = process.env, { userConfig = true } = {}) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    const name = key.toUpperCase();
    if (!name.startsWith('GIT_')) out[key] = value;
    else if (KEPT.some((k) => k.test(name)) && (userConfig || !USER_CONFIG.test(name))) out[key] = value;
  }
  // A missing object is never fetched on demand: this kit makes no partial clone.
  out.GIT_NO_LAZY_FETCH = '1';
  if (!userConfig) Object.assign(out, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NULL_FILE });
  return out;
}

let emptyDir;
/** A place with no hooks in it. On Windows `/dev/null` is an ordinary path, so an empty folder of our own stands in. */
function noHooks() {
  if (process.platform !== 'win32') return '/dev/null';
  if (!emptyDir) {
    emptyDir = mkdtempSync(join(tmpdir(), 'no-hooks-'));
    process.on('exit', () => rmSync(emptyDir, { recursive: true, force: true }));
  }
  return emptyDir;
}

/**
 * Settings given on the command line, which win over every config file: no
 * hook, no file-system monitor, no `ext` transport, no step into a submodule
 * (which is a repository of its own, with its own config), no signature check
 * when a commit is shown, no pager, and every fetched object checked.
 */
export const guardArgs = () => [
  '--no-pager',
  ...[
    `core.hooksPath=${noHooks()}`, 'core.fsmonitor=false', 'core.untrackedCache=false', 'core.pager=cat',
    'protocol.ext.allow=never', 'submodule.recurse=false', 'status.submoduleSummary=false', 'diff.ignoreSubmodules=all',
    'log.showSignature=false', 'fetch.fsckObjects=true',
  ].flatMap((pair) => ['-c', pair]),
];

function spawnGit(argv, env, { allowFail = false, bytes = false, input } = {}) {
  // Spawned from a neutral folder: on Windows a program is looked up in the
  // working directory first, and that must never be a folder under inspection.
  const run = spawnSync('git', argv, { cwd: tmpdir(), env, input, encoding: bytes ? 'buffer' : 'utf8', maxBuffer: MAX_BUFFER, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  if (run.error) throw new Error(`git: ${run.error.message}`);
  const stderr = run.stderr.toString('utf8').trim();
  if (run.status !== 0 && !allowFail) {
    const command = argv.find((a, i) => !a.startsWith('-') && argv[i - 1] !== '-c' && argv[i - 1] !== '-C') ?? 'command';
    throw Object.assign(new Error(`git ${command} failed (exit ${run.status}): ${stderr || run.stdout.toString('utf8').trim()}`), { status: run.status, stderr });
  }
  return { status: run.status, stdout: bytes ? run.stdout : run.stdout.trim(), stderr };
}

/**
 * Run git in a repository this kit made, or the developer's own: never one
 * that arrived from somewhere else (use `readRepository` for that). `dir` is
 * the folder to run in. Returns { status, stdout, stderr }; stdout is trimmed
 * text, or the raw bytes with `bytes`.
 */
export function git(args, { dir, env = process.env, userConfig = true, allowFail = false, bytes = false, input } = {}) {
  return spawnGit([...guardArgs(), ...(dir === undefined ? [] : ['-C', resolve(dir)]), ...args], gitEnv(env, { userConfig }), { allowFail, bytes, input });
}

// Settings that describe the disk a checkout is on, or how its line endings
// were written. Without them a clean checkout can look changed. Each value
// must be one of these words, so nothing else reaches the config we write.
const DISK_KEYS = ['filemode', 'symlinks', 'ignorecase', 'precomposeunicode', 'autocrlf', 'eol', 'trustctime', 'checkstat'];
const PLAIN_VALUE = /^(true|false|yes|no|on|off|0|1|input|lf|crlf|native|default|minimal)$/i;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The guards for a call against a folder's own `.git`: also no transport at all, and nothing written. */
const locatorEnv = (env, userConfig) => ({ ...gitEnv(env, { userConfig }), GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' });

/**
 * Run `rev-parse` or `config` against the folder's own `.git`. Nothing else
 * may: these two read no object and no index.
 */
function locate(top, args, { env, userConfig, allowFail = false }) {
  if (args[0] !== 'rev-parse' && args[0] !== 'config') throw new Error(`git ${args[0]} must not run against an unvetted .git`);
  return spawnGit([...guardArgs(), '-C', top, ...args], locatorEnv(env, userConfig), { allowFail });
}

/**
 * Open the repository holding `dir` for reading, call `fn` with a view of it,
 * and clean up. The view has:
 *
 * - `top`: `dir`, resolved. `topLevel`: the working tree's top folder.
 * - `head`: the commit at HEAD, or null when there is none.
 * - `shallow`: whether the folder says its history is cut short.
 * - `git(args, opts)`: run a git command that reads the folder's objects,
 *   index and working tree, with none of its config, hooks or attributes.
 * - `config(args, opts)`: run `git config` against the folder's own config,
 *   for a value the caller reads as text.
 *
 * `userConfig` says whether the developer's own git config applies.
 */
export function readRepository(dir, { env = process.env, userConfig = false } = {}, fn) {
  const top = realpathSync(dir);
  const opts = { env, userConfig };
  const where = locate(top, ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-path', 'objects', '--git-path', 'index', '--show-object-format', '--is-shallow-repository'], opts).stdout.split('\n');
  if (where.length !== 6) throw new Error(`git rev-parse failed: ${top} has a path with a line break in it`);
  const [topLevel, gitDir, objects, index, format, shallow] = where;
  const under = (p) => (isAbsolute(p) ? p : join(top, p));
  if (format !== 'sha1' && format !== 'sha256') throw new Error(`git rev-parse failed: unknown object format ${format}`);
  const named = locate(top, ['rev-parse', '--verify', '--quiet', 'HEAD'], { ...opts, allowFail: true }).stdout;
  const disk = locate(top, ['config', '-z', '--get-regexp', `^core\\.(${DISK_KEYS.join('|')})$`], { ...opts, allowFail: true }).stdout
    // `key\nvalue`, or the key alone for a setting written with no value (true).
    .split('\0').filter(Boolean).map((entry) => entry.split('\n')).map(([key, value = 'true', ...more]) => [key, more.length ? '' : value])
    .filter(([key, value]) => DISK_KEYS.includes(key.slice('core.'.length)) && PLAIN_VALUE.test(value));

  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'read-git-')));
  try {
    for (const d of ['objects', 'refs', 'info']) mkdirSync(join(scratch, d));
    writeFileSync(join(scratch, 'HEAD'), 'ref: refs/heads/none\n');
    writeFileSync(join(scratch, 'config'), [
      '[core]', `\trepositoryformatversion = ${format === 'sha1' ? 0 : 1}`, '\tbare = false',
      ...disk.map(([key, value]) => `\t${key.slice('core.'.length)} = ${value.toLowerCase()}`),
      ...(format === 'sha1' ? [] : ['[extensions]', `\tobjectformat = ${format}`]),
      '',
    ].join('\n'));
    // Data git expects beside the index: a split index's shared half, and the
    // folder's own ignore patterns. Linked where the disk allows, else copied.
    const bring = (from, to) => {
      try {
        if (!lstatSync(from).isFile()) return;
      } catch {
        return;
      }
      try {
        symlinkSync(from, to);
      } catch {
        copyFileSync(from, to);
      }
    };
    let entries = [];
    try {
      entries = readdirSync(gitDir);
    } catch { /* no listing: nothing to bring */ }
    for (const name of entries.filter((n) => /^sharedindex\.[0-9a-f]+$/.test(n))) bring(join(gitDir, name), join(scratch, name));
    bring(join(under(objects), '..', 'info', 'exclude'), join(scratch, 'info', 'exclude'));

    const readEnv = {
      ...locatorEnv(env, userConfig),
      GIT_DIR: scratch, GIT_WORK_TREE: topLevel, GIT_OBJECT_DIRECTORY: under(objects), GIT_INDEX_FILE: under(index), GIT_NO_REPLACE_OBJECTS: '1',
    };
    const run = (args, { allowFail = false, bytes = false } = {}) => spawnGit([...guardArgs(), '-C', top, ...args], readEnv, { allowFail, bytes });
    // HEAD is taken from the folder as a name only; the object is read here.
    let head = null;
    if (OBJECT_ID.test(named)) {
      const commit = run(['rev-parse', '--verify', '--quiet', `${named}^{commit}`], { allowFail: true }).stdout;
      if (OBJECT_ID.test(commit)) {
        head = commit;
        writeFileSync(join(scratch, 'HEAD'), `${head}\n`);
      }
    }
    return fn({ top, topLevel, head, shallow: shallow === 'true', git: run, config: (args, o = {}) => locate(top, ['config', ...args], { ...opts, ...o }) });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// What `git init`, `git remote add` and `git config user.*` leave in a new
// repository. None of them names a program.
const PLAIN_KEYS = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol)$/,
  /^extensions\.(objectformat|refstorage)$/,
  /^user\.(name|email)$/,
  /^init\.defaultbranch$/,
  /^remote\.[^.]+\.(url|fetch)$/,
  /^branch\..+\.(remote|merge)$/,
];

/**
 * The settings in the `.git/config` of the repository holding `dir` that a
 * plain new repository would not have, in the order they appear. Files it
 * includes are not followed, so an `include.path` is itself in the list. A
 * caller about to write into a `.git` it did not make refuses when this is
 * not empty.
 */
export function unknownLocalConfig(dir, { env = process.env } = {}) {
  const keys = locate(realpathSync(dir), ['config', '--local', '--no-includes', '-z', '--name-only', '--list'], { env, userConfig: false }).stdout.split('\0').filter(Boolean);
  return [...new Set(keys.filter((key) => !PLAIN_KEYS.some((k) => k.test(key))))];
}
