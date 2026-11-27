// Two fixture skills in two scratch source repositories, a manifest that pins
// them, and a bundle built from it with the fake scanner.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../../lib/bundle.mjs';
import { sha256 } from '../../lib/hash.mjs';

// The fileHash a review of a file holding `text` records.
export const fileHash = (text) => sha256(Buffer.from(text));
import { scratch, skillMd, sourceRepo } from './scratch.mjs';

export const FAKE_SCANNER = join(dirname(fileURLToPath(import.meta.url)), 'fake-scanner.mjs');

export function fixtureManifest(t, { extraSkills = {}, outsideFiles = {} } = {}) {
  const ours = sourceRepo(t, {
    'agents/skills/alpha/SKILL.md': skillMd('alpha'),
    'agents/skills/alpha/references/notes.md': 'notes\r\n',
    ...extraSkills,
  }, 'ours-');
  const outside = sourceRepo(t, {
    'skills/tools/beta/SKILL.md': skillMd('beta'),
    LICENSE: 'MIT License\n\nCopyright (c) beta authors\n',
    ...outsideFiles,
  }, 'outside-');
  const skills = [
    { name: 'alpha', kind: 'own', source: ours.url, commit: ours.first, path: 'agents/skills/alpha', licence: 'UNLICENSED (proprietary, no licence file)', hash: '' },
    { name: 'beta', kind: 'outside', source: outside.url, commit: outside.first, path: 'skills/tools/beta', licence: 'MIT', hash: '' },
  ];
  const data = { version: 1, registry: 'https://github.com/acme/skills.git', skills };
  const dir = scratch(t, 'manifest-');
  const file = join(dir, 'manifest.json');
  const write = (d = data) => writeFileSync(file, `${JSON.stringify(d, null, 2)}\n`);
  write();
  return { ours, outside, data, file, write, out: scratch(t, 'out-') };
}

export function fakeBundle(t, fx, { version = 'v0.1.0', mode = 'clean', writeHashes = false } = {}) {
  return buildBundle({
    manifestFile: fx.file, version, outDir: fx.out, writeHashes,
    scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: mode },
  });
}

export function bundleIn(t, opts) {
  const fx = fixtureManifest(t);
  return { fx, result: fakeBundle(t, fx, opts) };
}

export const json = (data) => `${JSON.stringify(data, null, 2)}\n`;

// Two packs in two scratch repositories. The "platform" repository holds a pack
// file and three own skills with no pins (`tools` requires `base`), plus a tool
// list. The "app" repository holds one own skill and a pack file, not committed,
// that uses the platform's pack for `tools`.
export function packRepos(t, { platformFiles = {}, platformPack: overPlatform = {} } = {}) {
  const platform = sourceRepo(t, {
    'skills/base/SKILL.md': skillMd('base'),
    'skills/tools/SKILL.md': skillMd('tools'),
    'skills/extra/SKILL.md': skillMd('extra'),
    LICENSE: 'MIT License\n\nCopyright (c) platform authors\n',
    ...platformFiles,
  }, 'platform-');
  const platformPack = {
    version: 1, name: 'platform', registry: 'https://github.com/acme/platform.git',
    skills: [
      { name: 'base', kind: 'own', path: 'skills/base', licence: 'MIT' },
      { name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT', requires: ['base'] },
      { name: 'extra', kind: 'own', path: 'skills/extra', licence: 'MIT' },
    ],
    prerequisites: [{ name: 'Platform tool', command: 'platform-tool', args: ['--version'], minVersion: '1.0.0' }],
    ...overPlatform,
  };
  const platformCommit = platform.commit({ 'pack.json': json(platformPack) }, 'platform pack');
  const app = sourceRepo(t, { 'skills/app-skill/SKILL.md': skillMd('app-skill') }, 'app-');
  const appPack = {
    version: 1, name: 'app', registry: 'https://github.com/acme/app.git',
    uses: [{ source: platform.url, commit: platformCommit, path: 'pack.json', skills: ['tools'] }],
    skills: [{ name: 'app-skill', kind: 'own', path: 'skills/app-skill', licence: 'Proprietary (no licence file)' }],
    prerequisites: [{ name: 'App tool', command: 'app-tool', args: ['--version'], minVersion: '2.0' }],
  };
  const appFile = join(app.dir, 'pack.json');
  const writeApp = (data = appPack) => writeFileSync(appFile, json(data));
  writeApp();
  return { platform, platformPack, platformCommit, platformFile: join(platform.dir, 'pack.json'), app, appPack, appFile, writeApp, out: scratch(t, 'out-') };
}

// A pack in its own scratch repository, committed; returns its address and commit.
export function packRepo(t, pack, files = {}, prefix = 'pack-') {
  const repo = sourceRepo(t, { ...files, 'pack.json': json(pack) }, prefix);
  return { ...repo, file: join(repo.dir, 'pack.json'), use: (skills) => ({ source: repo.url, commit: repo.first, path: 'pack.json', ...(skills ? { skills } : {}) }) };
}

export function fakePackBundle(file, out, { version = 'v0.1.0', mode = 'clean', writeHashes = false, skills = [] } = {}) {
  // mode: the fake scanner's FAKE_SCANNER_MODE.
  return buildBundle({ packFile: file, version, outDir: out, writeHashes, skills, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: mode } });
}
