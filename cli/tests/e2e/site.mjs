#!/usr/bin/env node
// The site phase of the air-gap test: no network. A scratch home and git config,
// one bare repository on disk per bundle as the site's git server, and one
// scratch project. It imports the tool file and each bundle, applies the printed
// npm and git settings, runs every printed `npx skills add` line in the one
// project, compares the lock with each bundle's snapshot, then restores from the
// lock in a clean copy of the project. Writes <dir>/site.json and exits non-zero
// on any failure. connected.json lists the bundles (`bundles`), or names one
// (`bundleFile`, `snapshot`). AIKIT_E2E_SKIP_SETTING=<pack name> leaves that
// pack's git setting out, to prove the setting is what makes it install.
//
//   node cli/tests/e2e/site.mjs <dir>
// With AIKIT_E2E_REQUIRE_ISOLATION=1 it also fails unless a public fetch fails.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillHash } from '../../lib/hash.mjs';
import { OPEN_CLI } from '../../lib/tool.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'aikit.mjs');
const dir = resolve(process.argv[2] ?? '');
const connected = JSON.parse(readFileSync(join(dir, 'connected.json'), 'utf8'));
const bundles = connected.bundles ?? [{ bundleFile: connected.bundleFile, snapshot: connected.snapshot }];
const allSkills = bundles.flatMap((b) => b.snapshot.skills);
const site = join(dir, 'site');
rmSync(site, { recursive: true, force: true });
const home = join(site, 'home');
const project = join(site, 'project');
for (const d of [home, project]) mkdirSync(d, { recursive: true });

const result = { steps: [], ok: false };
const step = (name, data) => {
  result.steps.push({ name, ...data });
  console.log(`[site] ${name}: ${JSON.stringify(data)}`);
};

// Everything runs with this environment only: nothing from the developer's.
const env = {
  PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
  HOME: home,
  TMPDIR: process.env.TMPDIR ?? '/tmp',
  GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_TERMINAL_PROMPT: '0',
  npm_config_update_notifier: 'false',
  DISABLE_TELEMETRY: '1',
};
writeFileSync(env.GIT_CONFIG_GLOBAL, '');

function sh(line, cwd, timeout = 180_000) {
  const started = Date.now();
  const r = spawnSync('/bin/sh', ['-c', line], { cwd, env, encoding: 'utf8', timeout });
  return { status: r.status, signal: r.signal, seconds: (Date.now() - started) / 1000, out: `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') };
}

async function probe() {
  try {
    await fetch('https://github.com', { signal: AbortSignal.timeout(5000) });
    return 'reached github.com';
  } catch (error) {
    return `failed: ${error.cause?.code ?? error.message}`;
  }
}

function lockHashes(projectDir) {
  const lock = JSON.parse(readFileSync(join(projectDir, 'skills-lock.json'), 'utf8'));
  return Object.fromEntries(Object.entries(lock.skills).map(([name, e]) => [name, { lock: e.computedHash, source: e.source, ref: e.ref, commit: e.commit }]));
}

function compare(projectDir, label) {
  const locked = lockHashes(projectDir);
  const rows = allSkills.map((s) => {
    const installed = join(projectDir, '.agents', 'skills', s.name);
    const disk = existsSync(installed) ? skillHash(installed) : null;
    return { name: s.name, manifest: s.hash, lock: locked[s.name]?.lock ?? null, disk, source: locked[s.name]?.source, ref: locked[s.name]?.ref };
  });
  step(`compare (${label})`, { rows });
  return rows.every((r) => r.lock === r.manifest && r.disk === r.manifest);
}

let failure = null;
try {
  const reach = await probe();
  step('isolation probe', { github: reach });
  if (process.env.AIKIT_E2E_REQUIRE_ISOLATION === '1' && !reach.startsWith('failed')) throw new Error('isolation required, but github.com was reached');

  // The tool file first: it fills the npm cache that the install lines read.
  const toolImport = spawnSync(process.execPath, [BIN, 'tool', 'import', join(dir, connected.toolFile), '--to', join(site, 'npm-cache')], { env, encoding: 'utf8' });
  step('aikit tool import', { status: toolImport.status, stdout: toolImport.stdout, stderr: toolImport.stderr });
  if (toolImport.status !== 0) throw new Error('tool import failed');
  // The printed settings, read the way a shell reads them.
  const exports = toolImport.stdout.split('\n').filter((l) => l.startsWith('export npm_config_'));
  if (exports.length !== 3) throw new Error('tool import did not print the npm settings');
  const read = spawnSync('/bin/sh', ['-c', `${exports.join('\n')}\nprintf '%s\\0%s\\0%s' "$npm_config_cache" "$npm_config_offline" "$npm_config_registry"`], { env, encoding: 'utf8' });
  [env.npm_config_cache, env.npm_config_offline, env.npm_config_registry] = read.stdout.split('\0');
  step('npm settings', { npm_config_cache: env.npm_config_cache, npm_config_offline: env.npm_config_offline, npm_config_registry: env.npm_config_registry });
  if (env.npm_config_cache !== join(site, 'npm-cache') || env.npm_config_offline !== 'true' || !env.npm_config_registry) throw new Error('the printed npm settings do not name the cache and its registry');
  const again = spawnSync(process.execPath, [BIN, 'tool', 'import', join(dir, connected.toolFile), '--to', join(site, 'npm-cache')], { env, encoding: 'utf8' });
  step('aikit tool import, again', { status: again.status, stdout: again.stdout });
  if (again.status !== 0 || !again.stdout.includes('nothing to do')) throw new Error('a second tool import was not a no-op');

  const adds = [];
  for (const b of bundles) {
    const label = b.snapshot.name ?? 'skills';
    const server = join(site, 'server', `${label}.git`);
    mkdirSync(server, { recursive: true });
    spawnSync('git', ['init', '-q', '--bare', server], { env });
    const imported = spawnSync(process.execPath, [BIN, 'mirror', 'import', join(dir, b.bundleFile), '--to', `file://${server}`], { env, encoding: 'utf8' });
    step(`aikit mirror import (${label})`, { status: imported.status, stdout: imported.stdout, stderr: imported.stderr });
    if (imported.status !== 0) throw new Error(`import of ${label} failed`);
    const lines = imported.stdout.split('\n');
    const setting = lines.find((l) => l.startsWith('git config --global '));
    const own = lines.filter((l) => l.includes(` ${OPEN_CLI} add `));
    if (!setting || own.length !== b.snapshot.skills.length) throw new Error(`import of ${label} did not print the git setting and one add line per skill`);
    adds.push(...own);
    if (process.env.AIKIT_E2E_SKIP_SETTING === label) {
      step(`git setting left out (${label})`, { line: setting });
      continue;
    }
    const applied = sh(setting, project);
    step(`apply git setting (${label})`, { line: setting, status: applied.status });
    if (applied.status !== 0) throw new Error('git setting failed');
  }
  spawnSync('git', ['init', '-q', project], { env });
  for (const line of adds) {
    const r = sh(line, project);
    step('install', { line, status: r.status, signal: r.signal, seconds: r.seconds, tail: r.out.trim().split('\n').slice(-6) });
    if (r.status !== 0) throw new Error(`install failed: ${line}`);
  }
  if (!compare(project, 'after add')) throw new Error('lock or installed hash differs from the manifest');

  // Restore from the lock alone, in a clean copy of the project.
  const clean = join(site, 'project-restore');
  mkdirSync(clean, { recursive: true });
  spawnSync('git', ['init', '-q', clean], { env });
  copyFileSync(join(project, 'skills-lock.json'), join(clean, 'skills-lock.json'));
  const restoreLine = `npx -y ${OPEN_CLI} install --frozen-lockfile -y`;
  const restored = sh(restoreLine, clean);
  step('restore', { line: restoreLine, status: restored.status, seconds: restored.seconds, tail: restored.out.trim().split('\n').slice(-6) });
  if (restored.status !== 0) throw new Error('restore failed');
  if (!compare(clean, 'after restore')) throw new Error('restored hash differs from the manifest');
  result.ok = true;
} catch (error) {
  failure = error.message;
  step('FAILED', { error: failure });
}
writeFileSync(join(dir, 'site.json'), `${JSON.stringify(result, null, 2)}\n`);
process.exit(result.ok ? 0 : 1);
