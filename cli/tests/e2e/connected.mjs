#!/usr/bin/env node
// The connected phase of the air-gap test (network allowed): build the bundle from
// the real manifest with the real scanner, and pack the pinned open skills CLI's
// npm cache as the tool file, so `npx` can run it offline. Writes
// <dir>/connected.json.
//
//   node cli/tests/e2e/connected.mjs <dir> [version]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../../lib/bundle.mjs';
import { OPEN_CLI, packTool } from '../../lib/tool.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dir = resolve(process.argv[2] ?? '');
const version = process.argv[3] ?? 'v0.0.0-tracer';
mkdirSync(dir, { recursive: true });

const started = Date.now();
const bundle = buildBundle({
  manifestFile: join(ROOT, 'registry', 'manifest.json'), version, outDir: join(dir, 'out'),
  scanner: process.env.AIKIT_SCANNER || undefined, log: (l) => console.log(l),
});
const bundleSeconds = (Date.now() - started) / 1000;
console.log(`bundle: ${bundle.file} (${bundle.size} bytes) in ${bundleSeconds}s`);

// The open CLI crosses the gap as its own file beside the bundle: `aikit tool pack`.
const tool = packTool({ outDir: join(dir, 'out'), log: (l) => console.log(l) });
console.log(`tool file: ${tool.file} (${tool.size} bytes, ${tool.files} cache files; skills --version: ${tool.reported})`);

writeFileSync(join(dir, 'connected.json'), `${JSON.stringify({
  bundleFile: relative(dir, bundle.file), bundleBytes: bundle.size, bundleSeconds, entries: bundle.entries,
  toolFile: relative(dir, tool.file), toolBytes: tool.size, cacheBytes: tool.cacheBytes, openCli: OPEN_CLI, openCliVersion: tool.reported, snapshot: bundle.snapshot,
}, null, 2)}\n`);
