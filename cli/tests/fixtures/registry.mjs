// Two fixture skills in two scratch source repositories, a manifest that pins
// them, and a bundle built from it with the fake scanner.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../../lib/bundle.mjs';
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
    { name: 'alpha', kind: 'generic', source: ours.url, commit: ours.first, path: 'agents/skills/alpha', licence: 'UNLICENSED (proprietary, no licence file)', hash: '' },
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
