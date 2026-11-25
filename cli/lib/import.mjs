// `aikit mirror import`: check a bundle file, then push its tag to the site's git
// repository, and print what a site developer needs to install from it.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { sha256 } from './hash.mjs';
import { parseManifest, registryShorthand } from './manifest.mjs';
import { checkTreeHashes, VERSION_PATTERN } from './bundle.mjs';
import { runGit } from './git.mjs';
import { readTar } from './tar.mjs';
import { NAME } from './name.mjs';
import { OPEN_CLI, toolFileName } from './tool.mjs';


const ENTRY = /^(repo\.bundle|manifest\.json|SHA256SUMS|reports\/[a-z0-9][a-z0-9._-]*\.json|licences\/[a-z0-9][a-z0-9._-]*\.txt)$/;

// Every entry is one the bundler writes, every entry but SHA256SUMS is listed in
// it with a matching digest, and it lists nothing else.
export function verifyBundle(buffer) {
  const entries = readTar(buffer);
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  for (const name of byName.keys()) if (!ENTRY.test(name)) throw new Error(`bundle: unexpected entry ${name}`);
  for (const required of ['repo.bundle', 'manifest.json', 'SHA256SUMS']) {
    if (!byName.has(required)) throw new Error(`bundle: missing ${required}`);
  }
  const listed = new Map();
  for (const line of byName.get('SHA256SUMS').toString('utf8').split('\n').filter(Boolean)) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!m || listed.has(m[2])) throw new Error('bundle: SHA256SUMS is malformed');
    listed.set(m[2], m[1]);
  }
  for (const [name, data] of byName) {
    if (name === 'SHA256SUMS') continue;
    if (!listed.has(name)) throw new Error(`bundle: not in SHA256SUMS: ${name}`);
    if (listed.get(name) !== sha256(data)) throw new Error(`bundle: checksum mismatch: ${name}`);
  }
  for (const name of listed.keys()) if (!byName.has(name)) throw new Error(`bundle: listed but missing: ${name}`);
  let snapshot;
  try {
    snapshot = parseManifest(JSON.parse(byName.get('manifest.json').toString('utf8')));
  } catch (error) {
    throw new Error(`bundle: manifest.json: ${error.message}`);
  }
  if (!VERSION_PATTERN.test(snapshot.tag ?? '') || !/^[0-9a-f]{40}$/.test(snapshot.commit ?? '')) {
    throw new Error('bundle: manifest.json has no valid tag and commit');
  }
  return { byName, snapshot };
}

const shellWord = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

// A local path (no scheme, no `host:` form) becomes an absolute file:// address,
// so it means the same in the push and in the printed git setting.
function siteAddress(to) {
  if (typeof to !== 'string' || to === '' || to.startsWith('-')) throw new Error('--to must be the git address of the site\'s repository');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(to) || (!isAbsolute(to) && /^[^/]+:/.test(to))) return to;
  return `file://${resolve(to)}`;
}

export function importBundle({ file, to: given, env = process.env }) {
  const to = siteAddress(given);
  const { byName, snapshot } = verifyBundle(readFileSync(file));
  const work = realpathSync(mkdtempSync(join(tmpdir(), `${NAME}-import-`)));
  try {
    const gitBundle = join(work, 'repo.bundle');
    writeFileSync(gitBundle, byName.get('repo.bundle'));
    const bare = join(work, 'repo.git');
    runGit(['clone', '-q', '--bare', gitBundle, bare], { env });
    const tagged = runGit(['-C', bare, 'rev-parse', `refs/tags/${snapshot.tag}^{commit}`], { env, allowFail: true }).stdout;
    if (tagged !== snapshot.commit) throw new Error(`bundle: tag ${snapshot.tag} is ${tagged || 'missing'}, the manifest says ${snapshot.commit}`);
    // Catches a git bundle that disagrees with its own manifest. It cannot catch a
    // bundle rebuilt whole with matching checksums: that needs a signature (D391).
    checkTreeHashes(bare, snapshot.tag, snapshot.skills.map((s) => ({ ...s, at: `skills/${s.kind}/${s.name}` })), work, env);
    // Only the tag: each bundle is a fresh history, so a branch could not move forward.
    const ref = `refs/tags/${snapshot.tag}`;
    const pushed = runGit(['-C', bare, 'push', '-q', '--', to, `${ref}:${ref}`], { env, allowFail: true });
    if (pushed.status !== 0) throw new Error(`push failed: ${pushed.stderr}`);
    const shorthand = registryShorthand(snapshot.registry);
    const lines = [
      `Imported ${snapshot.tag} (${snapshot.commit}) into ${to}.`,
      'Point the registry\'s address at this mirror, once per developer machine:',
      `git config --global ${shellWord(`url.${to}.insteadOf`)} ${shellWord(snapshot.registry)}`,
      `Then, with npm reading the open skills CLI's cache (\`${NAME} tool import ${toolFileName()}\`, once per tool version), install each skill:`,
      ...snapshot.skills.map((s) => `DISABLE_TELEMETRY=1 npx -y ${OPEN_CLI} add ${shorthand}@${snapshot.tag} --skill ${s.name} -y`),
    ];
    return { snapshot, lines };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
