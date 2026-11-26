#!/usr/bin/env node
// The connected phase of the two-pack air-gap test (network allowed): build a
// "platform" pack and an "app" pack that uses it, as two scratch repositories
// under <dir>/repos; bundle each with the real scanner; pack the open skills
// CLI's npm cache. Writes <dir>/connected.json, which site.mjs reads.
//
//   node cli/tests/e2e/connected-packs.mjs <dir> [version]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { buildBundle } from '../../lib/bundle.mjs';
import { OPEN_CLI, packTool } from '../../lib/tool.mjs';
import { git, skillMd, writeFiles } from '../fixtures/scratch.mjs';

const dir = resolve(process.argv[2] ?? '');
const version = process.argv[3] ?? 'v0.1.0';
const repos = join(dir, 'repos');
rmSync(repos, { recursive: true, force: true });
const json = (d) => `${JSON.stringify(d, null, 2)}\n`;

function repo(name, files) {
  const at = join(repos, name);
  mkdirSync(at, { recursive: true });
  git(at, 'init', '-q', '-b', 'trunk');
  writeFiles(at, files);
  git(at, 'add', '-A');
  git(at, 'commit', '-q', '-m', name);
  return { at, commit: git(at, 'rev-parse', 'HEAD') };
}

const platformPack = {
  version: 1, name: 'platform', registry: 'https://github.com/acme/platform.git',
  skills: [
    { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
    { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'] },
  ],
  prerequisites: [{ name: 'Git', command: 'git', args: ['--version'], minVersion: '2.30.0' }],
};
const platform = repo('platform', {
  'skills/base/SKILL.md': skillMd('base'), 'skills/tools/SKILL.md': skillMd('tools'),
  LICENSE: 'MIT License\n', 'pack.json': json(platformPack),
});
const appPack = {
  version: 1, name: 'app', registry: 'https://github.com/acme/app.git',
  uses: [{ source: `file://${platform.at}`, commit: platform.commit, path: 'pack.json', skills: ['tools'] }],
  skills: [{ name: 'app-skill', kind: 'own', path: 'skills/app-skill', licence: 'Proprietary' }],
  prerequisites: [{ name: 'Node.js', command: 'node', args: ['--version'], minVersion: '22.0.0' }],
};
const app = repo('app', { 'skills/app-skill/SKILL.md': skillMd('app-skill'), 'pack.json': json(appPack) });

const started = Date.now();
const bundles = [join(platform.at, 'pack.json'), join(app.at, 'pack.json')].map((packFile) => {
  const b = buildBundle({ packFile, version, outDir: join(dir, 'out'), scanner: process.env.AIKIT_SCANNER || undefined, log: (l) => console.log(l) });
  console.log(`bundle: ${b.file} (${b.size} bytes)`);
  return { bundleFile: relative(dir, b.file), bundleBytes: b.size, snapshot: b.snapshot };
});
const bundleSeconds = (Date.now() - started) / 1000;
const tool = packTool({ outDir: join(dir, 'out'), log: (l) => console.log(l) });
console.log(`tool file: ${tool.file} (${tool.size} bytes)`);
writeFileSync(join(dir, 'connected.json'), `${JSON.stringify({
  bundles, bundleSeconds, toolFile: relative(dir, tool.file), toolBytes: tool.size, openCli: OPEN_CLI, openCliVersion: tool.reported,
}, null, 2)}\n`);
