// `aikit adopt`: an existing project moves to the shared layout. Its
// `.claude/skills` folder's skills go to `.agents/skills`, `.claude/skills`
// becomes the one link, and the record moves beside the shared folder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adoptRepo } from '../lib/adopt.mjs';
import { skillHash } from '../lib/hash.mjs';
import { RECORD } from '../lib/record.mjs';
import { syncSkills } from '../lib/sync.mjs';
import { scratch, skillMd, writeFiles } from './fixtures/scratch.mjs';

const AIKIT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aikit.mjs');
const entries = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const shared = (dir) => join(dir, '.agents', 'skills');

// A project in the old layout: an installed skill with its record in .claude,
// a team's own skill, and OpenSpec's skill with its per-skill link.
function oldLayout(t) {
  const dir = scratch(t, 'project-');
  writeFiles(dir, {
    '.claude/skills/humanizer/SKILL.md': skillMd('humanizer'),
    '.claude/skills/team-notes/SKILL.md': skillMd('team-notes'),
    '.agents/skills/openspec-explore/SKILL.md': skillMd('openspec-explore'),
  });
  symlinkSync('../../.agents/skills/openspec-explore', join(dir, '.claude', 'skills', 'openspec-explore'));
  const hash = skillHash(join(dir, '.claude', 'skills', 'humanizer'));
  writeFileSync(join(dir, '.claude', RECORD), JSON.stringify({ version: 1, skills: { humanizer: { hash, pack: 'p', source: 'https://example.invalid/h.git', commit: 'c', path: '.' } } }));
  return dir;
}

test('the old .claude/skills folder moves into .agents/skills, OpenSpec\'s link goes, and .claude/skills becomes the link', (t) => {
  const dir = oldLayout(t);
  const r = adoptRepo({ dir });
  assert.equal(r.state, 'folder');
  assert.deepEqual(r.moved, [{ name: 'humanizer', kind: 'move' }, { name: 'openspec-explore', kind: 'drop' }, { name: 'team-notes', kind: 'move' }]);
  assert.deepEqual(entries(shared(dir)), ['humanizer', 'openspec-explore', 'team-notes']);
  assert.ok(lstatSync(join(shared(dir), 'openspec-explore')).isDirectory());
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
  assert.equal(existsSync(join(dir, '.claude', RECORD)), false);
  assert.ok(JSON.parse(readFileSync(join(dir, '.agents', RECORD), 'utf8')).skills.humanizer);
  assert.deepEqual(r.sync.problems, []);
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
});

test('adopting twice changes nothing the second time', (t) => {
  const dir = oldLayout(t);
  adoptRepo({ dir });
  const r = adoptRepo({ dir });
  assert.equal(r.state, 'adopted');
  assert.deepEqual(r.moved, []);
  assert.deepEqual(r.sync, { changes: [], problems: [] });
});

test('a .claude/skills link to the project\'s own skills folder becomes the record\'s own folder, with a link per skill', (t) => {
  const dir = scratch(t, 'project-');
  writeFiles(dir, { 'agents/skills/aoh-compose/SKILL.md': skillMd('aoh-compose'), 'agents/skills/aoh-conventions/SKILL.md': skillMd('aoh-conventions'), 'agents/skills/registry.json': '{}' });
  mkdirSync(join(dir, '.claude'));
  symlinkSync('../agents/skills', join(dir, '.claude', 'skills'));
  const r = adoptRepo({ dir });
  assert.equal(r.state, 'link');
  assert.equal(r.own, 'agents/skills');
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
  assert.deepEqual(entries(shared(dir)), ['aoh-compose', 'aoh-conventions']);
  assert.equal(readlinkSync(join(shared(dir), 'aoh-compose')), '../../agents/skills/aoh-compose');
  assert.equal(JSON.parse(readFileSync(join(dir, '.agents', RECORD), 'utf8')).own, 'agents/skills');
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
});

test('a per-skill link in the old folder keeps pointing at its skill from the shared folder', (t) => {
  const dir = scratch(t, 'project-');
  writeFiles(dir, { 'agents/skills/aoh-compose/SKILL.md': skillMd('aoh-compose'), 'tools/deep/one/SKILL.md': skillMd('one') });
  mkdirSync(join(dir, '.claude', 'skills'), { recursive: true });
  symlinkSync('../../agents/skills/aoh-compose', join(dir, '.claude', 'skills', 'aoh-compose'));
  symlinkSync('../../tools/deep/one', join(dir, '.claude', 'skills', 'one'));
  const r = adoptRepo({ dir, own: 'agents/skills' });
  assert.deepEqual(r.moved, [{ name: 'aoh-compose', kind: 'relink' }, { name: 'one', kind: 'relink' }]);
  assert.equal(readFileSync(join(shared(dir), 'one', 'SKILL.md'), 'utf8'), skillMd('one'));
  assert.equal(readlinkSync(join(shared(dir), 'aoh-compose')), '../../agents/skills/aoh-compose');
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
});

test('a name in both folders: the same content is kept once, different content is refused before anything moves', (t) => {
  const same = oldLayout(t);
  writeFiles(same, { '.agents/skills/team-notes/SKILL.md': skillMd('team-notes') });
  assert.deepEqual(adoptRepo({ dir: same }).moved.find((m) => m.name === 'team-notes'), { name: 'team-notes', kind: 'drop' });
  const differ = oldLayout(t);
  writeFiles(differ, { '.agents/skills/team-notes/SKILL.md': skillMd('team-notes', '# another\n') });
  assert.throws(() => adoptRepo({ dir: differ }), /nothing was moved: \.claude\/skills\/team-notes and \.agents\/skills\/team-notes both exist and differ/);
  assert.ok(lstatSync(join(differ, '.claude', 'skills')).isDirectory());
  assert.deepEqual(entries(join(differ, '.claude', 'skills')), ['humanizer', 'openspec-explore', 'team-notes']);
  assert.ok(existsSync(join(differ, '.claude', RECORD)));
});

test('a link out of the project is refused, and nothing moves', (t) => {
  const dir = oldLayout(t);
  symlinkSync(scratch(t, 'outside-'), join(dir, '.claude', 'skills', 'outside'));
  assert.throws(() => adoptRepo({ dir }), /nothing was moved: .*outside is a link out of the project/);
  assert.deepEqual(entries(shared(dir)), ['openspec-explore']);
  const linked = scratch(t, 'project-');
  mkdirSync(join(linked, '.claude'));
  symlinkSync(scratch(t, 'elsewhere-'), join(linked, '.claude', 'skills'));
  assert.throws(() => adoptRepo({ dir: linked }), /points at .*, outside the project/);
});

test('a project with no .claude/skills gets the layout', (t) => {
  const dir = scratch(t, 'project-');
  const r = adoptRepo({ dir });
  assert.equal(r.state, 'fresh');
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
  assert.deepEqual(syncSkills({ dir, check: true }).problems, []);
});

test('aikit adopt prints what moved and what to commit', (t) => {
  const dir = oldLayout(t);
  const r = spawnSync(process.execPath, [AIKIT, 'adopt', '--dir', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^moved +humanizer$/m);
  assert.match(r.stdout, /^dropped +openspec-explore/m);
  assert.match(r.stdout, /^linked +\.claude\/skills -> \.\.\/\.agents\/skills$/m);
  assert.match(r.stdout, /git add -A \.agents \.claude \.gitattributes/);
  const again = spawnSync(process.execPath, [AIKIT, 'adopt', '--dir', dir], { encoding: 'utf8' });
  assert.match(again.stdout, /already uses the shared layout/);
});

test('a twin is dropped only when its bytes are the same: a .git folder or other line endings make it a clash', (t) => {
  for (const [what, extra] of [
    ['a .git folder', { '.claude/skills/team-notes/.git/HEAD': 'ref: refs/heads/main\n' }],
    ['CRLF line endings', { '.claude/skills/team-notes/SKILL.md': skillMd('team-notes').replace(/\n/g, '\r\n') }],
  ]) {
    const dir = oldLayout(t);
    writeFiles(dir, { '.agents/skills/team-notes/SKILL.md': skillMd('team-notes'), ...extra });
    assert.throws(() => adoptRepo({ dir }), /team-notes both exist and differ/, what);
    assert.ok(existsSync(join(dir, '.claude', 'skills', 'team-notes', 'SKILL.md')), what);
  }
});

test('a Finder .DS_Store file does not stop adopt', (t) => {
  const dir = oldLayout(t);
  writeFiles(dir, { '.claude/skills/.DS_Store': 'x', '.agents/skills/.DS_Store': 'y' });
  const r = adoptRepo({ dir });
  assert.equal(r.state, 'folder');
  assert.equal(readlinkSync(join(dir, '.claude', 'skills')), '../.agents/skills');
});
