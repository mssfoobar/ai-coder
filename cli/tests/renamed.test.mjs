// The four stage skills were renamed. Each old name stays for one release as
// a pointer: a folder holding only a SKILL.md that names the new skill. The
// registry lists it at the old path and makes it require the new skill, so an
// install over a team's old folder replaces it and brings the new one.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPack, RECORD } from '../lib/install.mjs';
import { loadManifest, readRenamedTo, readSkillName } from '../lib/manifest.mjs';
import { FAKE_SCANNER, json } from './fixtures/registry.mjs';
import { git, scratch, skillMd, sourceRepo } from './fixtures/scratch.mjs';

const LIMIT = { timeout: 120_000 };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILLS = join(ROOT, 'agents', 'skills');
const RENAMED = { 'agent-context': 'briefing', 'verify-changes': 'cross-check', 'specify-changes': 'go-no-go', 'share-skills': 'sops' };
const versionOf = (dir) => /^metadata:\n(?:[ \t]+.*\n)*?[ \t]+version:\s*["']?([\d.]+)/m.exec(readFileSync(join(dir, 'SKILL.md'), 'utf8'))?.[1];
const descriptionOf = (dir) => /^description:([\s\S]*?)^\S/m.exec(readFileSync(join(dir, 'SKILL.md'), 'utf8'))?.[1].replace(/\s+/g, ' ').trim();

test('each pointer folder holds only SKILL.md, named as its folder, with a version and the skill it was renamed to', () => {
  for (const [old, now] of Object.entries(RENAMED)) {
    const dir = join(SKILLS, old);
    assert.deepEqual(readdirSync(dir), ['SKILL.md'], `${old} holds only its SKILL.md`);
    assert.equal(readSkillName(dir), old);
    assert.equal(readRenamedTo(dir), now, `${old} names ${now}`);
    assert.ok(existsSync(join(SKILLS, now, 'SKILL.md')), `${now} is a skill folder`);
    assert.equal(readRenamedTo(join(SKILLS, now)), null, `${now} is a real skill, not another pointer`);
    assert.equal(readSkillName(join(SKILLS, now)), now);
    assert.ok(versionOf(dir), `${old} has a metadata.version`);
    assert.equal(versionOf(dir), versionOf(join(SKILLS, now)), `${old} carries ${now}'s version`);
  }
});

test('the pointers are exactly the four old names', () => {
  const pointers = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory() && readRenamedTo(join(SKILLS, d.name)) !== null).map((d) => d.name).sort();
  assert.deepEqual(pointers, Object.keys(RENAMED).sort());
});

test('a pointer\'s description says where the skill went and carries none of the old trigger phrases', () => {
  for (const [old, now] of Object.entries(RENAMED)) {
    const description = descriptionOf(join(SKILLS, old));
    assert.ok(description.includes(now), `${old}'s description names ${now}`);
    assert.match(description, /renamed/i);
    assert.doesNotMatch(description, /Trigger on|Use it when/i, `${old}'s description would compete with ${now}`);
    // No sentence of the real skill's description survives in the pointer's.
    for (const phrase of descriptionOf(join(SKILLS, now)).match(/"[^"]+"/g) ?? []) assert.ok(!description.includes(phrase), `${old} still says ${phrase}`);
  }
});

test('the registry: each old name is own, at its old path, and requires its new name; each new name is at agents/skills/<new>', () => {
  const registry = loadManifest(join(ROOT, 'registry', 'manifest.json'));
  const entry = (name) => registry.skills.find((s) => s.name === name);
  for (const [old, now] of Object.entries(RENAMED)) {
    assert.ok(entry(old), `${old} is in the registry`);
    assert.equal(entry(old).kind, 'own');
    assert.equal(entry(old).path, `agents/skills/${old}`);
    assert.deepEqual(entry(old).requires, [now]);
    assert.ok(entry(now), `${now} is in the registry`);
    assert.equal(entry(now).kind, 'own');
    assert.equal(entry(now).path, `agents/skills/${now}`);
    assert.equal(entry(now).requires, undefined, `${now} requires nothing`);
    // Pinned, as every own entry is: an unpinned one resolves to file://<clone>, and an install would refuse to replace a team's recorded old skill.
    for (const s of [entry(old), entry(now)]) {
      assert.equal(s.source, registry.registry, `${s.name} is pinned to the kit's own address`);
      assert.match(s.commit, /^[0-9a-f]{40}$/, `${s.name} is pinned to a commit`);
    }
  }
});

test('an install over a recorded old skill turns it into its pointer and puts the new skill beside it', LIMIT, (t) => {
  // The kit before the rename: one full skill, with a second file.
  const kit = sourceRepo(t, { 'skills/old-name/SKILL.md': skillMd('old-name', '# the full skill\n'), 'skills/old-name/references/more.md': 'more\n' }, 'kit-');
  const before = kit.first;
  // The kit after: the skill under its new name, and a pointer at the old path.
  const pointer = '---\nname: old-name\ndescription: Renamed to new-name.\nmetadata:\n  version: 0.2.0\n  renamed-to: new-name\n---\n\nFollow ../new-name/SKILL.md.\n';
  git(kit.dir, 'rm', '-q', 'skills/old-name/references/more.md');
  const head = kit.commit({ 'skills/new-name/SKILL.md': skillMd('new-name', '# the full skill\n'), 'skills/new-name/references/more.md': 'more\n', 'skills/old-name/SKILL.md': pointer }, 'rename');
  const packFile = join(scratch(t, 'pack-'), 'pack.json');
  const entry = (name, commit, more = {}) => ({ name, kind: 'own', source: kit.url, commit, path: `skills/${name}`, licence: 'MIT', ...more });
  writeFileSync(packFile, json({ version: 3, name: 'team', registry: 'https://github.com/acme/team.git', skills: [entry('old-name', before)] }));
  const project = scratch(t, 'project-');
  const install = (skills) => installPack({ packFile, scope: 'project', dir: project, skills, scanner: FAKE_SCANNER, env: { ...process.env, FAKE_SCANNER_MODE: 'clean' } });
  install([]);
  const shared = join(project, '.agents', 'skills');
  assert.deepEqual(readdirSync(join(shared, 'old-name')).sort(), ['SKILL.md', 'references']);

  // The team's pack still says the old name, and only that: the new skill comes with it.
  writeFileSync(packFile, json({ version: 3, name: 'team', registry: 'https://github.com/acme/team.git', skills: [entry('old-name', head, { requires: ['new-name'] }), entry('new-name', head)] }));
  const r = install(['old-name']);
  assert.deepEqual(r.results.map((x) => [x.name, x.action]), [['new-name', 'installed'], ['old-name', 'updated']]);
  assert.deepEqual(readdirSync(join(shared, 'old-name')), ['SKILL.md'], 'the old folder\'s other files are gone');
  assert.equal(readRenamedTo(join(shared, 'old-name')), 'new-name');
  assert.match(readFileSync(join(shared, 'new-name', 'SKILL.md'), 'utf8'), /the full skill/);
  const record = JSON.parse(readFileSync(join(project, '.agents', RECORD), 'utf8'));
  assert.deepEqual(Object.keys(record.skills).sort(), ['new-name', 'old-name']);
  assert.equal(record.skills['old-name'].commit, head);
});
