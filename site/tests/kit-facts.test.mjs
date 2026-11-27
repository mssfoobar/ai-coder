// kit-facts.mjs reads the kit's files and fails loudly when one is missing or changed shape.
// Each case runs it on a fixture copy of the sources, never on the real files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { site } from './build.mjs';

const repository = join(site, '..');
const script = join(site, 'scripts/kit-facts.mjs');
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kit-facts-'));
  cpSync(join(repository, 'README.md'), join(root, 'README.md'));
  for (const skill of ['agent-readiness', 'agent-context', 'verify-changes']) {
    cpSync(join(repository, 'agents/skills', skill, 'SKILL.md'), join(root, 'agents/skills', skill, 'SKILL.md'), { recursive: true });
  }
  const table = 'agents/skills/agent-readiness/references/criteria.json';
  cpSync(join(repository, table), join(root, table));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = () => spawnSync(process.execPath, [script, '--root', root, '--out', join(root, 'facts.json')], { encoding: 'utf8' });
const edit = (path, change) => writeFileSync(join(root, path), change(readFileSync(join(root, path), 'utf8')));

test('reads the fixture copy of the real sources', () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const facts = JSON.parse(readFileSync(join(root, 'facts.json'), 'utf8'));
  assert.ok(facts.criteria.count > 0);
  assert.ok(facts.install.commands.length > 0);
});

for (const [what, change, message] of [
  ['a renamed "## Install" heading', ['README.md', (t) => t.replace('## Install', '## Installing')], /README\.md has no "## Install" heading/],
  ['an install section with no sh block', ['README.md', (t) => t.replace(/(## Install[\s\S]*?)```sh/, '$1```text')], /no ```sh block under "## Install"/],
  ['a start-here item that is not a criterion', ['agents/skills/agent-readiness/references/criteria.json', (t) => t.replace('"agents_md",', '"no_such_criterion",')], /start-here item "no_such_criterion"/],
  ['a table that is not JSON', ['agents/skills/agent-readiness/references/criteria.json', (t) => t.slice(0, -10)], /criteria\.json is not valid JSON/],
  ['a skill with no version', ['agents/skills/verify-changes/SKILL.md', (t) => t.replace(/\n\s+version:[^\n]*/, '')], /verify-changes\/SKILL\.md has no metadata\.version/],
  ['a beta note with the status moved out of metadata', ['agents/skills/agent-readiness/SKILL.md', (t) => t.replace(/\n  status: beta/, '').replace('metadata:', 'status: beta\nmetadata:')], /has a "> \*\*Beta\.\*\*" note but metadata\.status is not beta/],
  ['a beta skill with no beta note', ['agents/skills/agent-readiness/SKILL.md', (t) => t.replace('> **Beta.**', '> **Note.**')], /in beta but has no "> \*\*Beta\.\*\*" note/],
]) {
  test(`stops on ${what}, naming it`, () => {
    edit(...change);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  });
}

test('stops on a missing file, naming it', () => {
  rmSync(join(root, 'README.md'));
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md is missing/);
});

test('says for each skill whether its folder holds tests of its own', () => {
  // The fixture copies each SKILL.md only, so no skill has a tests folder until one is made here.
  mkdirSync(join(root, 'agents/skills/verify-changes/tests'));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const facts = JSON.parse(readFileSync(join(root, 'facts.json'), 'utf8'));
  assert.deepEqual([facts.skills['verify-changes'].tests, facts.skills['agent-context'].tests], [true, false]);
});

test('reads version and status only under metadata:, not from another block', () => {
  edit('agents/skills/verify-changes/SKILL.md', (t) => t.replace('metadata:', 'compatibility:\n  version: 9.9.9\n  status: beta\nmetadata:'));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const facts = JSON.parse(readFileSync(join(root, 'facts.json'), 'utf8'));
  assert.notEqual(facts.skills['verify-changes'].version, '9.9.9');
  assert.notEqual(facts.skills['verify-changes'].status, 'beta');
});
