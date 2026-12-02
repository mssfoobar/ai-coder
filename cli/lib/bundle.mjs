// `aikit skills bundle`: fetch each manifest entry at its pin, hash it, scan it,
// lay it out under skills/<kind>/<name>/ in a fresh git repository, tag it, and
// write one bundle file.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fetchAtPin } from './fetch.mjs';
import { hashFiles, sha256, skillFiles } from './hash.mjs';
import { checkSkillName, ROOT, selectSkills } from './manifest.mjs';
import { resolvePack } from './resolve.mjs';
import { scanSkill } from './scan.mjs';
import { requireReviewed } from './reviews.mjs';
import { FIXED_COMMIT_ENV, runGit } from './git.mjs';
import { writeTar } from './tar.mjs';
import { NAME, VERSION } from './name.mjs';

export const VERSION_PATTERN = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;

// A pack's name, when it has one, so two packs can share an output folder.
export const bundleFileName = (version, name) => `${name ?? 'skills'}-${version}.tar`;

// The licence text that travels with a skill: a licence file in the skill folder,
// else at the repository root. A skill at the repository root has only its
// listed files, so its licence file must be one of them. An outside skill
// without one is refused; for our own skills the bundle records that there is
// none. A symlink is never read: it could point at any file on the machine
// building the bundle.
function licenceText(entry, skillDir) {
  const root = entry.path === ROOT;
  const dirs = root ? [skillDir] : [skillDir, skillDir.slice(0, skillDir.length - entry.path.length - 1)];
  for (const dir of dirs) {
    const found = readdirSync(dir).filter((f) => LICENCE_FILE.test(f) && lstatSync(join(dir, f)).isFile()).sort()[0];
    if (found) return readFileSync(join(dir, found));
  }
  if (entry.kind === 'outside') throw new Error(`an outside skill must carry its licence file${root ? ' (a skill at the repository root must list it in files)' : ''}`);
  return Buffer.from(`No licence file at ${entry.source} ${entry.commit}.\nThe manifest records: ${entry.licence}\n`);
}

// Copy exactly the files the hash covers, so the bundle holds what was hashed.
export function copySkill(files, target) {
  for (const f of files) {
    if (f.name.includes('\\')) throw new Error(`a file name holds a backslash: ${f.name}`);
    const to = join(target, f.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(f.source));
    if (statSync(f.source).mode & 0o111) chmodSync(to, 0o755);
  }
}

// One resolved entry, checked as a bundle or an install needs it: fetched at its
// pin, its name and hash as the pack says, every reviewed file still as
// reviewed, and a clean scan with the reviewed hits and partial files only.
export function checkEntry(entry, { work, scanner, env }) {
  const dir = fetchAtPin(entry, work);
  checkSkillName(entry, dir);
  const files = skillFiles(dir);
  const hash = hashFiles(files);
  if (entry.hash && entry.hash !== hash) throw new Error(`hash ${hash} differs from the manifest's ${entry.hash}`);
  requireReviewed(entry, files);
  const scan = scanSkill(dir, { command: scanner, env, workDir: work, accepted: entry.accepted ?? [], partial: entry.partial ?? [] });
  if (hashFiles(skillFiles(dir)) !== hash) throw new Error('the scanner changed the skill folder');
  return { dir, files, hash, scan };
}

function processEntry(entry, { work, repo, scanner, env }) {
  const { dir, files, hash, scan } = checkEntry(entry, { work, scanner, env });
  const licence = licenceText(entry, dir);
  const at = `skills/${entry.kind}/${entry.name}`;
  copySkill(files, join(repo, at));
  mkdirSync(join(repo, 'licences'), { recursive: true });
  writeFileSync(join(repo, 'licences', `${entry.name}.txt`), licence);
  const r = scan.report.risk_assessment ?? {};
  return {
    snapshot: {
      ...entry, hash, at,
      scan: { tool: scan.tool, version: scan.version, result: scan.result, score: r.score, recommendation: r.recommendation, findings: scan.report.issues?.length ?? 0, accepted: scan.accepted, acceptedHits: scan.acceptedHits, analysis: scan.analysis, partialFiles: scan.partialFiles, seconds: scan.seconds },
    },
    report: Buffer.from(`${JSON.stringify(scan.report, null, 2)}\n`),
    licence,
  };
}

// Clone `ref` from a git repository or bundle and require its tree to be exactly
// the snapshot: regular files only, each skill's hashed files and one licence
// per skill, nothing else, and each skill's hash equal to its snapshot hash.
// The hash alone is not enough: it skips `__pycache__`, `metadata.json` and
// outside links, so content of those kinds could ride along unscanned.
// The bundler runs it on its own output; import runs it before pushing. The
// content may be untrusted, so no user or system git config (filters) applies.
export function checkTreeHashes(source, ref, skills, work, parentEnv) {
  const env = { ...parentEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const tree = join(realpathSync(mkdtempSync(join(work, 'check-'))), 'tree');
  runGit(['clone', '-q', '--no-checkout', source, tree], { env });
  const listed = runGit(['-C', tree, 'ls-tree', '-r', '-z', '--full-tree', `refs/tags/${ref}`], { env }).stdout
    .split('\0').filter(Boolean).map((line) => {
      const tab = line.indexOf('\t');
      return { mode: line.slice(0, 6), path: line.slice(tab + 1) };
    });
  const odd = listed.filter((e) => e.mode !== '100644' && e.mode !== '100755').map((e) => e.path);
  if (odd.length) throw new Error(`the bundled tree holds links or submodules: ${odd.join(', ')}`);
  runGit(['-C', tree, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', `refs/tags/${ref}`], { env });
  const expected = new Set();
  for (const s of skills) {
    const dir = join(tree, s.at);
    if (!existsSync(dir)) throw new Error(`${s.name}: ${s.at} is missing from the bundled tree`);
    const files = skillFiles(dir);
    const got = hashFiles(files);
    if (got !== s.hash) throw new Error(`${s.name}: the bundled tree hashes to ${got}, the manifest says ${s.hash}`);
    for (const f of files) expected.add(`${s.at}/${f.name}`);
    expected.add(`licences/${s.name}.txt`);
  }
  const extra = listed.map((e) => e.path).filter((p) => !expected.has(p));
  if (extra.length) throw new Error(`the bundled tree holds files outside the hashed skills and licences: ${extra.join(', ')}`);
}

// A git environment that ignores the user's and the system's settings.
const isolatedGit = (env) => ({ ...env, ...FIXED_COMMIT_ENV, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

// `packFile` is the pack (`manifestFile` is the other spelling); its `uses` are
// resolved first. `skills` names the skills to bundle (all when empty); each
// one's `requires` are pulled in, and every skill comes after the skills it
// requires. The snapshot records each skill's home pack and carries the root
// pack's prerequisites, never a used pack's.
export function buildBundle({ packFile, manifestFile, version, outDir, skills = [], writeHashes = false, scanner, env = process.env, log = () => {} }) {
  if (!VERSION_PATTERN.test(version ?? '')) throw new Error(`version must look like v1.2.3 or v1.2.3-pre, got ${version}`);
  const packPath = packFile ?? manifestFile;
  const original = readFileSync(packPath);
  const work = realpathSync(mkdtempSync(join(tmpdir(), `${NAME}-bundle-`)));
  try {
    const resolved = resolvePack(packPath, { work });
    const manifest = resolved.pack;
    const chosen = selectSkills({ skills: resolved.skills }, skills);
    const file = join(outDir, bundleFileName(version, manifest.name));
    if (existsSync(file)) throw new Error(`${file} already exists`);
    const repo = join(work, 'registry');
    const gitEnv = isolatedGit(env);
    runGit(['init', '-q', '-b', 'main', repo], { env: gitEnv });
    const done = chosen.map((entry) => {
      log(`${entry.name} (${entry.pack}): fetching ${entry.source} at ${entry.commit}`);
      try {
        const result = processEntry(entry, { work, repo, scanner, env });
        log(`${entry.name}: hash ${result.snapshot.hash}; ${result.snapshot.scan.tool} ${result.snapshot.scan.version} ${result.snapshot.scan.result} (score ${result.snapshot.scan.score}, ${result.snapshot.scan.findings} findings, ${result.snapshot.scan.acceptedHits} accepted by ${result.snapshot.scan.accepted} entries, analysis ${result.snapshot.scan.analysis}${result.snapshot.scan.partialFiles ? ` (${result.snapshot.scan.partialFiles} reviewed partial files)` : ''}, ${result.snapshot.scan.seconds}s)`);
        return result;
      } catch (error) {
        throw new Error(`${entry.name}: ${error.message} (a skill of pack ${entry.pack})`);
      }
    });
    // -f: a .gitignore inside a skill must not drop a file that was hashed.
    runGit(['-C', repo, 'add', '-A', '-f'], { env: gitEnv });
    runGit(['-C', repo, 'commit', '-q', '-m', `skills ${version}`], { env: gitEnv });
    runGit(['-C', repo, 'tag', version], { env: gitEnv });
    const commit = runGit(['-C', repo, 'rev-parse', 'HEAD'], { env: gitEnv }).stdout;
    const gitBundle = join(work, 'repo.bundle');
    runGit(['-C', repo, 'bundle', 'create', '-q', gitBundle, 'HEAD', 'main', version], { env: gitEnv });
    checkTreeHashes(gitBundle, version, done.map((d) => d.snapshot), work, gitEnv);

    const snapshot = {
      // Format 2: a snapshot may carry a used pack's accepted hits, whatever the
      // root's format. Format 3 only when a skill has `files`, so a bundle with
      // no root skill still reads on an older version of this tool at a site.
      version: done.some((d) => d.snapshot.files) ? 3 : 2, ...(manifest.name ? { name: manifest.name } : {}), registry: manifest.registry, tag: version, commit, builtBy: `${NAME} ${VERSION}`,
      skills: done.map((d) => d.snapshot), ...(manifest.prerequisites ? { prerequisites: manifest.prerequisites } : {}),
    };
    const entries = [
      { name: 'repo.bundle', data: readFileSync(gitBundle) },
      { name: 'manifest.json', data: Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`) },
      ...done.map((d) => ({ name: `reports/${d.snapshot.name}.json`, data: d.report })),
      ...done.map((d) => ({ name: `licences/${d.snapshot.name}.txt`, data: d.licence })),
    ];
    const sums = entries.map((e) => `${sha256(e.data)}  ${e.name}\n`).join('');
    entries.push({ name: 'SHA256SUMS', data: Buffer.from(sums) });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, writeTar(entries), { flag: 'wx' });

    if (writeHashes) {
      const data = JSON.parse(original);
      // The loop visits this pack's own entries only: a used pack's hashes live in its own file.
      const hashes = new Map(done.map((d) => [d.snapshot.name, d.snapshot.hash]));
      for (const s of data.skills) if (!s.hash && hashes.has(s.name)) s.hash = hashes.get(s.name);
      writeFileSync(packPath, `${JSON.stringify(data, null, 2)}\n`);
    }
    return { file, snapshot, size: statSync(file).size, entries: entries.map((e) => ({ name: e.name, size: e.data.length })) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
