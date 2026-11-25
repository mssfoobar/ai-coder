#!/usr/bin/env node
// The connected phase of the air-gap test (network allowed): build the bundle from
// the real manifest with the real scanner, and fill an npm cache with the pinned
// open skills CLI so `npx` can run it offline. Writes <dir>/connected.json.
//
//   node cli/tests/e2e/connected.mjs <dir> [version]
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../../lib/bundle.mjs';
import { OPEN_CLI } from '../../lib/import.mjs';
import { du, offlineCacheDir } from './common.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dir = resolve(process.argv[2] ?? '');
const version = process.argv[3] ?? 'v0.0.0-tracer';
mkdirSync(dir, { recursive: true });

const started = Date.now();
const bundle = buildBundle({
  manifestFile: join(ROOT, 'registry', 'manifest.json'), version, outDir: join(dir, 'out'),
  scanner: process.env.AIC_SCANNER || undefined, log: (l) => console.log(l),
});
const bundleSeconds = (Date.now() - started) / 1000;
console.log(`bundle: ${bundle.file} (${bundle.size} bytes) in ${bundleSeconds}s`);

// The open CLI crosses the gap as an npm cache that `npx` itself filled, so the
// site's `npx` finds every request it makes. A cache filled by `npm install`
// is not enough: `npx` asks for full package metadata, which that cache lacks.
const cache = offlineCacheDir(dir);
const home = join(dir, 'connected-home');
mkdirSync(home, { recursive: true });
const warm = spawnSync('npx', ['-y', OPEN_CLI, '--version'], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH, HOME: home, npm_config_cache: cache, DISABLE_TELEMETRY: '1', npm_config_update_notifier: 'false' },
});
if (warm.status !== 0) throw new Error(`could not fill the npm cache: ${warm.stderr}`);
// Carry only npm's content cache. The `_npx` install tree beside it holds
// executable bits that a copy may drop (GitHub's artifacts do: the site's npx
// then fails with "skills: Permission denied"); without it npx rebuilds the tree.
for (const name of readdirSync(cache)) if (name !== '_cacache') rmSync(join(cache, name), { recursive: true, force: true });
console.log(`npm cache for ${OPEN_CLI}: ${du(cache)} bytes (skills --version: ${warm.stdout.trim()})`);

writeFileSync(join(dir, 'connected.json'), `${JSON.stringify({
  bundleFile: relative(dir, bundle.file), bundleBytes: bundle.size, bundleSeconds, entries: bundle.entries,
  cacheBytes: du(cache), openCli: OPEN_CLI, openCliVersion: warm.stdout.trim(), snapshot: bundle.snapshot,
}, null, 2)}\n`);
