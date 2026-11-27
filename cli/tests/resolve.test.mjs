// S2-S5: the resolver turns a pack into a flat list of pinned skills.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePack } from '../lib/resolve.mjs';
import { json, packRepo, packRepos } from './fixtures/registry.mjs';
import { git, scratch, skillMd } from './fixtures/scratch.mjs';

const resolve = (t, file, limits) => resolvePack(file, { work: scratch(t, 'work-'), ...(limits ? { limits } : {}) });
const brief = (r) => r.skills.map((s) => `${s.name}@${s.pack}`);
const LIMIT = { timeout: 60_000 };

// S2: own skills need no pin.
test('S2 an own skill with no pin resolves to the repository\'s HEAD', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = resolve(t, fx.appFile);
  const mine = r.skills.find((s) => s.name === 'app-skill');
  assert.equal(mine.commit, git(fx.app.dir, 'rev-parse', 'HEAD'));
  assert.equal(mine.source, `file://${fx.app.dir}`);
  assert.equal(mine.pack, 'app');
});

test('S2 refused: an uncommitted change in the skill folder', LIMIT, (t) => {
  const fx = packRepos(t);
  writeFileSync(join(fx.app.dir, 'skills/app-skill/SKILL.md'), skillMd('app-skill', '# edited, not committed\n'));
  assert.throws(() => resolve(t, fx.appFile), /app-skill: skills\/app-skill differs from HEAD .*\n.*SKILL\.md/);
});

test('S2 refused: an untracked file in a committed skill folder', LIMIT, (t) => {
  const fx = packRepos(t);
  writeFileSync(join(fx.app.dir, 'skills/app-skill/new.md'), 'x');
  assert.throws(() => resolve(t, fx.appFile), /app-skill: skills\/app-skill differs from HEAD/);
});

test('S2 refused: a skill folder that was never committed', LIMIT, (t) => {
  const fx = packRepos(t);
  const pack = structuredClone(fx.appPack);
  pack.skills.push({ name: 'fresh', kind: 'own', path: 'skills/fresh', licence: 'MIT' });
  fx.writeApp(pack);
  assert.throws(() => resolve(t, fx.appFile), /fresh: skills\/fresh is not a committed folder at HEAD/);
});

test('S2 refused: an own skill with no pin in a pack outside any git repository', LIMIT, (t) => {
  const fx = packRepos(t);
  const file = join(scratch(t, 'loose-'), 'pack.json');
  writeFileSync(file, json(fx.appPack));
  assert.throws(() => resolve(t, file), /needs the pack in a git repository/);
});

// S3: uses takes named skills at a pin.
test('S3 named skills arrive pinned to the used pack\'s commit, and a required skill comes too', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = resolve(t, fx.appFile);
  assert.deepEqual(brief(r), ['base@platform', 'tools@platform', 'app-skill@app']);
  for (const s of r.skills.slice(0, 2)) {
    assert.equal(s.commit, fx.platformCommit);
    assert.equal(s.source, fx.platform.url);
  }
  assert.ok(!r.skills.some((s) => s.name === 'extra'));
});

test('S3 the used pack\'s branch moving on changes nothing', LIMIT, (t) => {
  const fx = packRepos(t);
  const before = resolve(t, fx.appFile);
  // The tip drops the requires and moves tools: a resolver reading the tip would see it.
  const moved = structuredClone(fx.platformPack);
  moved.skills[1] = { name: 'tools', kind: 'own', path: 'skills/tools-moved', licence: 'MIT' };
  fx.platform.commit({ 'skills/tools-moved/SKILL.md': skillMd('tools'), 'pack.json': json(moved) }, 'move on');
  const after = resolve(t, fx.appFile);
  assert.deepEqual(after.skills, before.skills);
  assert.deepEqual(brief(after), ['base@platform', 'tools@platform', 'app-skill@app']);
});

test('S3 uses without a skills list takes them all', LIMIT, (t) => {
  const fx = packRepos(t);
  const pack = structuredClone(fx.appPack);
  delete pack.uses[0].skills;
  fx.writeApp(pack);
  assert.deepEqual(brief(resolve(t, fx.appFile)), ['base@platform', 'tools@platform', 'extra@platform', 'app-skill@app']);
});

const badUses = [
  ['a name the used pack lacks', (u) => { u.skills = ['nope']; }, /platform has no skill named "nope"/],
  ['a short commit', (u) => { u.commit = u.commit.slice(0, 7); }, /uses\[0\]: commit must be a full/],
  ['a branch name', (u) => { u.commit = 'trunk'; }, /uses\[0\]: commit must be a full/],
  ['an empty skills list', (u) => { u.skills = []; }, /uses\[0\]: skills must name at least one skill/],
  ['a commit the repository does not have', (u) => { u.commit = 'b'.repeat(40); }, /cannot fetch pack at b{40}/],
  ['a path that is not a file there', (u) => { u.path = 'skills'; }, /pack: path skills is not a file/],
];
for (const [what, fn, message] of badUses) {
  test(`S3 refused: ${what}`, LIMIT, (t) => {
    const fx = packRepos(t);
    const pack = structuredClone(fx.appPack);
    fn(pack.uses[0]);
    fx.writeApp(pack);
    assert.throws(() => resolve(t, fx.appFile), message);
  });
}

test('S3 refused: a used pack that fails the strict loader, naming where it came from', LIMIT, (t) => {
  const bad = packRepo(t, { version: 1, registry: 'https://github.com/acme/bad.git', skills: [{ name: 'b', kind: 'aoh', path: 'b', licence: 'MIT' }] });
  const fx = packRepos(t);
  fx.writeApp({ ...fx.appPack, uses: [bad.use()] });
  assert.throws(() => resolve(t, fx.appFile), /app: uses\[0\] \(file:.* pack\.json\): manifest: skills\[0\] \(b\): kind must be one of own, outside/);
});

test('S3 refused: a used pack file that is a symlink', LIMIT, (t) => {
  const fx = packRepos(t);
  git(fx.platform.dir, 'mv', 'pack.json', 'real.json');
  git(fx.platform.dir, 'commit', '-q', '-m', 'mv');
  symlinkSync('real.json', join(fx.platform.dir, 'pack.json'));
  const linked = fx.platform.commit({}, 'link');
  fx.writeApp({ ...fx.appPack, uses: [{ ...fx.appPack.uses[0], commit: linked }] });
  assert.throws(() => resolve(t, fx.appFile), /path pack\.json is reached through a symlink/);
});

// S4: packs chain and never loop.
function chain(t) {
  const c = packRepo(t, { version: 1, name: 'c', registry: 'https://github.com/acme/c.git', skills: [{ name: 'c1', kind: 'own', path: 's/c1', licence: 'MIT' }] }, { 's/c1/SKILL.md': skillMd('c1') }, 'c-');
  const b = packRepo(t, { version: 1, name: 'b', registry: 'https://github.com/acme/b.git', uses: [c.use(['c1'])], skills: [{ name: 'b1', kind: 'own', path: 's/b1', licence: 'MIT', requires: [] }] }, { 's/b1/SKILL.md': skillMd('b1') }, 'b-');
  return { b, c };
}

test('S4 A uses B uses C resolves, each skill pinned in its home pack', LIMIT, (t) => {
  const { b, c } = chain(t);
  const a = packRepo(t, { version: 1, name: 'a', registry: 'https://github.com/acme/a.git', uses: [b.use(['b1', 'c1'])], skills: [] }, {}, 'a-');
  const r = resolve(t, a.file);
  assert.deepEqual(brief(r), ['b1@b', 'c1@c']);
  assert.equal(r.skills[0].commit, b.first);
  assert.equal(r.skills[1].commit, c.first);
});

test('S4 A uses B uses A is refused, and the message names both', LIMIT, (t) => {
  const aRepo = packRepo(t, { version: 1, name: 'a', registry: 'https://github.com/acme/a.git', skills: [{ name: 'a1', kind: 'own', path: 's/a1', licence: 'MIT' }] }, { 's/a1/SKILL.md': skillMd('a1') }, 'a-');
  const b = packRepo(t, { version: 1, name: 'b', registry: 'https://github.com/acme/b.git', uses: [aRepo.use(['a1'])], skills: [{ name: 'b1', kind: 'own', path: 's/b1', licence: 'MIT' }] }, { 's/b1/SKILL.md': skillMd('b1') }, 'b-');
  aRepo.commit({ 'pack.json': json({ version: 1, name: 'a', registry: 'https://github.com/acme/a.git', uses: [b.use(['b1'])], skills: [{ name: 'a1', kind: 'own', path: 's/a1', licence: 'MIT' }] }) }, 'use b');
  assert.throws(() => resolve(t, aRepo.file), /uses loop: a uses b uses a/);
});

test('S4 a pack without a name that comes back is a loop by its address', LIMIT, (t) => {
  const x = packRepo(t, { version: 1, registry: 'https://github.com/acme/x.git', skills: [{ name: 'x1', kind: 'own', path: 's/x1', licence: 'MIT' }] }, { 's/x1/SKILL.md': skillMd('x1') }, 'x-');
  const y = packRepo(t, { version: 1, name: 'y', registry: 'https://github.com/acme/y.git', uses: [x.use(['x1'])], skills: [{ name: 'y1', kind: 'own', path: 's/y1', licence: 'MIT' }] }, { 's/y1/SKILL.md': skillMd('y1') }, 'y-');
  const xAgain = x.commit({ 'pack.json': json({ version: 1, registry: 'https://github.com/acme/x.git', uses: [y.use(['y1'])], skills: [{ name: 'x1', kind: 'own', path: 's/x1', licence: 'MIT' }] }) }, 'use y');
  const root = packRepo(t, { version: 1, name: 'root', registry: 'https://github.com/acme/root.git', uses: [{ ...x.use(['x1']), commit: xAgain }], skills: [] }, {}, 'root-');
  assert.throws(() => resolve(t, root.file), /uses loop: file:.* pack\.json uses y uses file:.* pack\.json/);
});

test('S4 the same skill reached twice with equal pins is kept once', LIMIT, (t) => {
  const fx = packRepos(t);
  const use = fx.appPack.uses[0];
  fx.writeApp({ ...fx.appPack, uses: [{ ...use, skills: ['tools'] }, { ...use, skills: ['base'] }] });
  assert.deepEqual(brief(resolve(t, fx.appFile)), ['base@platform', 'tools@platform', 'app-skill@app']);
});

test('S4 the same skill reached twice with different pins is refused, naming both origins', LIMIT, (t) => {
  const fx = packRepos(t);
  const later = fx.platform.commit({ 'skills/base/notes.md': 'more\n' }, 'later');
  const use = fx.appPack.uses[0];
  fx.writeApp({ ...fx.appPack, uses: [{ ...use, skills: ['base'] }, { ...use, commit: later, skills: ['base'] }] });
  assert.throws(() => resolve(t, fx.appFile), new RegExp(`skill "base" is reached twice with different pins: from platform \\(.* ${fx.platformCommit} skills/base\\) and from platform \\(.* ${later} skills/base\\)`));
});

test('S4 an own skill with the same name as a used one is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  fx.app.commit({ 'skills/tools/SKILL.md': skillMd('tools') }, 'clash');
  fx.writeApp({ ...fx.appPack, skills: [{ name: 'tools', kind: 'own', path: 'skills/tools', licence: 'MIT' }] });
  assert.throws(() => resolve(t, fx.appFile), /skill "tools" is reached twice with different pins: from platform .* and from app/);
});

test('S4 the same name at the same source and commit but another path is refused', LIMIT, (t) => {
  const fx = packRepos(t);
  fx.writeApp({ ...fx.appPack, skills: [{ name: 'base', kind: 'own', source: fx.platform.url, commit: fx.platformCommit, path: 'skills/extra', licence: 'MIT' }] });
  assert.throws(() => resolve(t, fx.appFile), /skill "base" is reached twice with different pins/);
});

test('S4 a pack reached by two routes is fetched once', LIMIT, (t) => {
  const { b, c } = chain(t);
  const b2 = packRepo(t, { version: 1, name: 'b2', registry: 'https://github.com/acme/b2.git', uses: [c.use(['c1'])], skills: [{ name: 'b2s', kind: 'own', path: 's/b2s', licence: 'MIT' }] }, { 's/b2s/SKILL.md': skillMd('b2s') }, 'b2-');
  const a = packRepo(t, { version: 1, name: 'a', registry: 'https://github.com/acme/a.git', uses: [b.use(['b1']), b2.use(['b2s']), c.use(['c1'])], skills: [] }, {}, 'a-');
  const work = scratch(t, 'work-');
  const r = resolvePack(a.file, { work });
  assert.deepEqual(brief(r), ['b1@b', 'b2s@b2', 'c1@c']);
  // b, b2 and c: three fetches, though c is reached three ways.
  assert.equal(readdirSync(work).filter((d) => d.startsWith('pack-')).length, 3);
});

test('S4 refused: a uses chain deeper than the limit, or more packs than the limit', LIMIT, (t) => {
  const { b } = chain(t);
  const a = packRepo(t, { version: 1, name: 'a', registry: 'https://github.com/acme/a.git', uses: [b.use(['b1'])], skills: [] }, {}, 'a-');
  assert.throws(() => resolve(t, a.file, { maxDepth: 1, maxPacks: 100 }), /uses chain deeper than 1 packs: a uses b uses file:/);
  assert.throws(() => resolve(t, a.file, { maxDepth: 16, maxPacks: 1 }), /uses reaches more than 1 packs/);
  assert.doesNotThrow(() => resolve(t, a.file, { maxDepth: 2, maxPacks: 2 }));
});

// S5: tool lists never cross.
test('S5 the resolved result holds only the root pack\'s prerequisites', LIMIT, (t) => {
  const fx = packRepos(t);
  const r = resolve(t, fx.appFile);
  assert.deepEqual(r.prerequisites, fx.appPack.prerequisites);
  assert.ok(!JSON.stringify(r).includes('platform-tool'));
});
