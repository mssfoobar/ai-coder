// `aikit tool pack` and `aikit tool import`: the open skills CLI crosses the air
// gap as its own file beside the skills bundle, an npm cache that `npx` filled.
// A site imports it once per pinned tool version, not once per bundle.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sha256 } from './hash.mjs';
import { isInsidePath } from './manifest.mjs';
import { readTar, writeTar } from './tar.mjs';
import { NAME, VERSION } from './name.mjs';
import { shellWord } from './shell.mjs';

// The open skills CLI, at the version this tool was proven with, and its
// tarball's npm integrity (`npm view skills@1.9.0 dist.integrity`). Change both
// together.
export const OPEN_CLI = 'skills@1.9.0';
export const OPEN_CLI_INTEGRITY = 'sha512-8p27fa6SnpDLrGIpqbhNIHg8+uukR2lg/0qDoKPk85pU3/zyXiU67tEjvXHLrzybBefIAWpWZ2Oc+enlvSSVqg==';
const [TOOL, TOOL_VERSION] = OPEN_CLI.split('@');

export const toolFileName = () => `${TOOL}-tool-${TOOL_VERSION}.tar`;
// The file a cache folder keeps to say which tool versions it holds.
export const MARKER = `${NAME}-tool.json`;
const CACHE = '_cacache';
const ENTRY = /^(index\.json|SHA256SUMS|files\/[1-9][0-9]*)$/;
const KEY_PREFIX = 'make-fetch-happen:request-cache:';
const CONTENT = /^_cacache\/content-v2\/sha512\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{124})$/;

// Where npm's content cache keeps the bytes whose integrity is `integrity`.
export function contentPath(integrity) {
  const m = /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(integrity ?? '');
  if (!m) throw new Error(`not a sha512 integrity: ${integrity}`);
  const hex = Buffer.from(m[1], 'base64').toString('hex');
  return `${CACHE}/content-v2/sha512/${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex.slice(4)}`;
}

// The cache's index entries: each line of an `index-v5` file is
// `<sha1 of the JSON>\t<JSON>`, and the JSON names a request `key` and the
// `integrity` of the content stored for it.
function indexEntries(index, byName) {
  const out = [];
  for (const f of index.files.filter((x) => x.path.startsWith(`${CACHE}/index-v5/`))) {
    for (const line of byName.get(f.entry).toString('utf8').split('\n').filter(Boolean)) {
      const tab = line.indexOf('\t');
      let entry;
      try {
        entry = JSON.parse(line.slice(tab + 1));
      } catch {
        throw new Error(`tool file: ${f.path} holds a line that is not an index entry`);
      }
      if (tab < 0 || typeof entry?.key !== 'string') throw new Error(`tool file: ${f.path} holds a line that is not an index entry`);
      out.push(entry);
    }
  }
  return out;
}

// The checksums inside a tool file prove only that it is whole: whoever can
// rewrite it can rewrite them. So every file in npm's content cache must hash
// to its own name; the pinned CLI's tarball must be there at the integrity
// pinned in this source; and `npx` must be led to that tarball: every cached
// copy of the CLI's package metadata names that integrity for the pinned
// version, and every index entry for the tarball points at it. The CLI's
// dependencies are resolved when the file is packed; nothing here pins them, as
// nothing yet signs a bundle (D391).
function checkContent(index, byName, integrity) {
  const content = new Map();
  for (const f of index.files) {
    const m = CONTENT.exec(f.path);
    if (f.path.startsWith(`${CACHE}/content-v2/`) && !m) throw new Error(`tool file: ${f.path} is not a sha512 content path`);
    if (m && createHash('sha512').update(byName.get(f.entry)).digest('hex') !== m[1] + m[2] + m[3]) throw new Error(`tool file: ${f.path} does not hash to its name`);
    if (m) content.set(f.path, byName.get(f.entry));
  }
  if (!content.has(contentPath(integrity))) throw new Error(`tool file: holds no ${OPEN_CLI} tarball with the pinned integrity ${integrity}`);
  const entries = indexEntries(index, byName);
  const metadata = entries.filter((e) => e.key.startsWith(KEY_PREFIX) && e.key.endsWith(`/${TOOL}`));
  const tarballs = entries.filter((e) => e.key.endsWith(`/${TOOL}/-/${TOOL}-${TOOL_VERSION}.tgz`));
  if (!metadata.length) throw new Error(`tool file: holds no package metadata for ${TOOL}`);
  for (const e of metadata) {
    let named;
    try {
      named = JSON.parse(content.get(contentPath(e.integrity)).toString('utf8')).versions[TOOL_VERSION].dist.integrity;
    } catch {
      named = null;
    }
    if (named !== integrity) throw new Error(`tool file: cached metadata for ${TOOL} does not name the pinned integrity for ${TOOL_VERSION}`);
  }
  if (tarballs.some((e) => e.integrity !== integrity)) throw new Error(`tool file: an index entry for the ${OPEN_CLI} tarball points elsewhere`);
  // npm keys its cache by the full request address, so the site must ask the
  // registry the cache was filled from.
  const registries = [...new Set(metadata.map((e) => e.key.slice(KEY_PREFIX.length, -TOOL.length)))];
  if (registries.length !== 1 || !/^https?:\/\/[^\s]+\/$/.test(registries[0])) throw new Error(`tool file: the metadata for ${TOOL} comes from ${registries.length} registries; expected one`);
  return registries[0];
}

// Every regular file under `dir`, as paths relative to `root`. A link or any
// other kind of file stops it: the cache must hold files only.
function filesUnder(root, dir = root, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) filesUnder(root, full, out);
    else if (e.isFile()) out.push(full.slice(root.length + 1).split('\\').join('/'));
    else throw new Error(`the npm cache holds something that is not a file: ${full.slice(root.length + 1)}`);
  }
  return out.sort();
}

// Fills a fresh npm cache by running the pinned CLI through `npx`, which asks for
// the full package metadata that a cache filled by `npm install` lacks. Only
// npm's content cache is kept: the `_npx` install tree beside it holds executable
// bits that a copy may drop, and `npx` rebuilds it from the cache.
export function packTool({ outDir, env = process.env, log = () => {}, integrity = OPEN_CLI_INTEGRITY }) {
  const file = join(outDir, toolFileName());
  if (existsSync(file)) throw new Error(`${file} already exists`);
  const work = realpathSync(mkdtempSync(join(tmpdir(), `${NAME}-tool-`)));
  try {
    const cache = join(work, 'npm-cache');
    const home = join(work, 'home');
    mkdirSync(home);
    log(`filling an npm cache with ${OPEN_CLI}`);
    const warm = spawnSync('npx', ['-y', OPEN_CLI, '--version'], {
      encoding: 'utf8',
      env: { PATH: env.PATH, HOME: home, npm_config_cache: cache, DISABLE_TELEMETRY: '1', npm_config_update_notifier: 'false', ...(env.npm_config_registry ? { npm_config_registry: env.npm_config_registry } : {}) },
    });
    if (warm.error) throw new Error(`npx could not run: ${warm.error.message}`);
    if (warm.status !== 0) throw new Error(`could not fill the npm cache: ${(warm.stderr || warm.stdout).trim().slice(-500)}`);
    if (!existsSync(join(cache, CACHE))) throw new Error(`npx left no ${CACHE} folder in the npm cache`);
    const paths = filesUnder(cache, join(cache, CACHE));
    const files = paths.map((path, i) => ({ path, entry: `files/${i + 1}`, data: readFileSync(join(cache, path)) }));
    const index = {
      tool: TOOL, version: TOOL_VERSION, reported: warm.stdout.trim(), builtBy: `${NAME} ${VERSION}`,
      files: files.map((f) => ({ path: f.path, entry: f.entry })),
    };
    const entries = [{ name: 'index.json', data: Buffer.from(`${JSON.stringify(index, null, 2)}\n`) }, ...files.map((f) => ({ name: f.entry, data: f.data }))];
    entries.push({ name: 'SHA256SUMS', data: Buffer.from(entries.map((e) => `${sha256(e.data)}  ${e.name}\n`).join('')) });
    const tar = writeTar(entries);
    verifyTool(tar, { integrity });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, tar, { flag: 'wx' });
    return { file, size: statSync(file).size, files: files.length, cacheBytes: files.reduce((n, f) => n + f.data.length, 0), reported: index.reported };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// Every entry is one `packTool` writes and is listed in SHA256SUMS with its
// digest; the index names each file entry once, under `_cacache/`; the tool is
// the pinned one, and its content passes `checkContent`.
export function verifyTool(buffer, { integrity = OPEN_CLI_INTEGRITY } = {}) {
  const entries = readTar(buffer);
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  for (const name of byName.keys()) if (!ENTRY.test(name)) throw new Error(`tool file: unexpected entry ${name}`);
  for (const required of ['index.json', 'SHA256SUMS']) if (!byName.has(required)) throw new Error(`tool file: missing ${required}`);
  const listed = new Map();
  for (const line of byName.get('SHA256SUMS').toString('utf8').split('\n').filter(Boolean)) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!m || listed.has(m[2])) throw new Error('tool file: SHA256SUMS is malformed');
    listed.set(m[2], m[1]);
  }
  for (const [name, data] of byName) {
    if (name === 'SHA256SUMS') continue;
    if (listed.get(name) !== sha256(data)) throw new Error(`tool file: checksum mismatch or not listed: ${name}`);
  }
  for (const name of listed.keys()) if (!byName.has(name)) throw new Error(`tool file: listed but missing: ${name}`);
  let index;
  try {
    index = JSON.parse(byName.get('index.json').toString('utf8'));
  } catch (error) {
    throw new Error(`tool file: index.json: ${error.message}`);
  }
  if (index?.tool !== TOOL || index.version !== TOOL_VERSION) {
    throw new Error(`tool file: holds ${index?.tool}@${index?.version}; this ${NAME} installs with ${OPEN_CLI}`);
  }
  if (!Array.isArray(index.files)) throw new Error('tool file: index.json has no file list');
  const used = new Set();
  for (const f of index.files) {
    if (!isInsidePath(f?.path) || !f.path.startsWith(`${CACHE}/`)) throw new Error(`tool file: refused path ${JSON.stringify(f?.path)}`);
    if (!byName.has(f.entry) || f.entry === 'index.json' || f.entry === 'SHA256SUMS' || used.has(f.entry)) throw new Error(`tool file: bad entry for ${f.path}`);
    used.add(f.entry);
  }
  if (used.size !== byName.size - 2) throw new Error('tool file: holds entries its index does not name');
  if (new Set(index.files.map((f) => f.path)).size !== index.files.length) throw new Error('tool file: a path is listed twice');
  const registry = checkContent(index, byName, integrity);
  return { index, byName, registry };
}

const readMarker = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, MARKER), 'utf8'));
  } catch {
    return null;
  }
};

// Write `data` at `dir/path`, refusing to go through anything that is not a
// plain folder or to replace anything that is not a plain file.
function place(dir, path, data) {
  let at = dir;
  for (const part of path.split('/').slice(0, -1)) {
    at = join(at, part);
    const kind = lstatSync(at, { throwIfNoEntry: false });
    if (kind && !kind.isDirectory()) throw new Error(`${at} is in the way: not a folder`);
    mkdirSync(at, { recursive: true });
  }
  const target = join(dir, path);
  const kind = lstatSync(target, { throwIfNoEntry: false });
  if (kind && !kind.isFile()) throw new Error(`${target} is in the way: not a file`);
  writeFileSync(target, data);
}

// Unpack the cache into `to` (a folder that is empty, or one an earlier import
// filled), once per tool version, and print how to point npm at it.
export function importTool({ file, to, integrity = OPEN_CLI_INTEGRITY }) {
  if (typeof to !== 'string' || to === '') throw new Error('--to must name the folder for the npm cache');
  const dir = resolve(to);
  const { index, byName, registry } = verifyTool(readFileSync(file), { integrity });
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw new Error(`${dir} is not a folder`);
  mkdirSync(dir, { recursive: true });
  const marker = readMarker(dir);
  if (!marker && readdirSync(dir).length) throw new Error(`${dir} is not empty and no earlier ${NAME} tool import filled it`);
  const settings = [`export npm_config_cache=${shellWord(dir)}`, 'export npm_config_offline=true', `export npm_config_registry=${shellWord(registry)}`];
  const have = marker?.versions ?? [];
  if (have.includes(OPEN_CLI)) {
    return { changed: false, lines: [`${dir} already holds ${OPEN_CLI}: nothing to do.`, 'Run the install lines with npm reading it:', ...settings] };
  }
  try {
    for (const f of index.files) place(dir, f.path, byName.get(f.entry));
  } catch (error) {
    // A folder this import found empty is left empty, so the same command can run again.
    if (!marker) for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
    throw error;
  }
  writeFileSync(join(dir, MARKER), `${JSON.stringify({ versions: [...have, OPEN_CLI].sort() }, null, 2)}\n`);
  return {
    changed: true,
    lines: [`Imported ${OPEN_CLI} (${index.files.length} files) into ${dir}.`, 'Run the install lines from `mirror import` with npm reading it:', ...settings],
  };
}
