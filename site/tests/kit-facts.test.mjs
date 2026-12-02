// kit-facts.mjs reads the kit's files and fails loudly when one is missing or changed shape.
// Each case runs it on a fixture copy of the sources, never on the real files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { site } from './build.mjs';
import { EVAL_SETS } from '../scripts/kit-facts.mjs';

const repository = join(site, '..');
const script = join(site, 'scripts/kit-facts.mjs');
let root;

// The eval result folders the script reads: one per set it cites.
const evalFolders = [
  ...EVAL_SETS.conventions.map((kit) => `${kit}/parcel-tracker-conventions`),
  ...EVAL_SETS.context.map((kit) => `${kit}/parcel-tracker-context`),
  `${EVAL_SETS.contextEarlier}/parcel-tracker-context`,
  `${EVAL_SETS.askRepeats}/cancel-status-repeats`,
  `${EVAL_SETS.specify}/parcel-tracker-specify`,
  `${EVAL_SETS.share}/parcel-tracker-share`,
  `${EVAL_SETS.starter}/starter`,
  `${EVAL_SETS.starterTask}/starter-task`,
].map((folder) => `evals/results/${folder}`);
const exampleSkill = 'evals/cases/parcel-tracker-share-write/solution/parcels-add-status/SKILL.md';
const conventionsSummary = `evals/results/${EVAL_SETS.conventions[0]}/parcel-tracker-conventions/summary.json`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kit-facts-'));
  cpSync(join(repository, 'README.md'), join(root, 'README.md'));
  for (const skill of ['agent-readiness', 'agent-context', 'verify-changes', 'specify-changes', 'share-skills']) {
    cpSync(join(repository, 'agents/skills', skill, 'SKILL.md'), join(root, 'agents/skills', skill, 'SKILL.md'), { recursive: true });
  }
  for (const folder of evalFolders) cpSync(join(repository, folder), join(root, folder), { recursive: true });
  cpSync(join(repository, exampleSkill), join(root, exampleSkill), { recursive: true });
  const starterKey = 'evals/cases/starter/tests/answer-key.json';
  cpSync(join(repository, starterKey), join(root, starterKey));
  const table = 'agents/skills/agent-readiness/references/criteria.json';
  cpSync(join(repository, table), join(root, table));
  // aikit init's file lists and the scanner it needs come from the CLI's own modules.
  for (const dir of ['cli/lib', 'cli/templates']) cpSync(join(repository, dir), join(root, dir), { recursive: true });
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
  assert.match(facts.quotes.askFirst, /^Ask before changing anything others depend on/);
  assert.match(facts.quotes.specifyLine, /^Before changing a public contract/);
  assert.match(facts.quotes.openspec, /^\d+\.\d+\.\d+$/);
  assert.equal(facts.evals.conventions.sets, EVAL_SETS.conventions.length);
  assert.match(facts.init.commands, /aikit\.mjs" init my-idea$/);
  assert.match(facts.init.again, /^git -C .* pull\n.*aikit\.mjs" init /);
  assert.ok(facts.init.files.github.includes('.github/workflows/check.yml'));
  assert.ok(facts.init.files.none.includes('docs/pull-request-template.md'));
  assert.ok(!facts.init.files.none.includes('.github/workflows/check.yml'));
  assert.match(facts.init.scanner.install, /skillspector==\d/);
});

for (const [what, change, message] of [
  ['a renamed "## Start a new repository" heading', ['README.md', (t) => t.replace('## Start a new repository', '## New repositories')], /README\.md has no "## Start a new repository" heading/],
  ['an init module that no longer exports its file lists', ['cli/lib/init.mjs', () => 'export const nothing = 1;\n'], /cli\/lib\/init\.mjs no longer exports initFiles and FORGES/],
  ['a check script whose size limit is not whole MB', ['cli/templates/init/check.tmpl', (t) => t.replace(/^limit=\d+$/m, 'limit=1000000')], /check\.tmpl no longer sets limit= to a whole number of MB/],
  ['no second sh block under "## Start a new repository"', ['README.md', (t) => t.replace('```sh\ngit -C', '```text\ngit -C')], /no ```sh block number 2 under "## Start a new repository"/],
  ['a starter answer key with no assess verdicts', ['evals/cases/starter/tests/answer-key.json', () => '{}\n'], /answer-key\.json has no "assess" verdicts/],
  ['a starter answer key that names no real criterion', ['evals/cases/starter/tests/answer-key.json', (t) => t.replace('"agents_md"', '"agent_md"')], /answer-key\.json names "agent_md", which is not a criterion/],
  ['a renamed "## Install" heading', ['README.md', (t) => t.replace('## Install', '## Installing')], /README\.md has no "## Install" heading/],
  ['an install section with no sh block', ['README.md', (t) => t.replace(/(## Install[\s\S]*?)```sh/, '$1```text')], /no ```sh block under "## Install"/],
  ['a start-here item that is not a criterion', ['agents/skills/agent-readiness/references/criteria.json', (t) => t.replace('"agents_md",', '"no_such_criterion",')], /start-here item "no_such_criterion"/],
  ['a table that is not JSON', ['agents/skills/agent-readiness/references/criteria.json', (t) => t.slice(0, -10)], /criteria\.json is not valid JSON/],
  ['a skill with no version', ['agents/skills/verify-changes/SKILL.md', (t) => t.replace(/\n\s+version:[^\n]*/, '')], /verify-changes\/SKILL\.md has no metadata\.version/],
  ['a beta note with the status moved out of metadata', ['agents/skills/agent-readiness/SKILL.md', (t) => t.replace(/\n  status: beta/, '').replace('metadata:', 'status: beta\nmetadata:')], /has a "> \*\*Beta\.\*\*" note but metadata\.status is not beta/],
  ['a beta skill with no beta note', ['agents/skills/agent-readiness/SKILL.md', (t) => t.replace('> **Beta.**', '> **Note.**')], /in beta but has no "> \*\*Beta\.\*\*" note/],
  ['a stage 3 or stage 4 skill that is gone', ['agents/skills/share-skills/SKILL.md', () => ''], /share-skills\/SKILL\.md has no front matter/],
  ['an ask-first sentence that is no longer introduced the same way', ['agents/skills/agent-context/SKILL.md', (t) => t.replace('write this sentence as it stands', 'write this')], /agent-context\/SKILL\.md no longer holds "write this sentence as it stands"/],
  ['an ask-first sentence that is no longer quoted', ['agents/skills/agent-context/SKILL.md', (t) => t.replace(/^> Ask before[\s\S]*?do it\.\n/m, 'Ask first.\n')], /agent-context\/SKILL\.md has no quoted line after/],
  ['a specification tool with no pinned version', ['agents/skills/specify-changes/SKILL.md', (t) => t.replaceAll(/@fission-ai\/openspec@\d+\.\d+\.\d+/g, '@fission-ai/openspec@latest')], /no longer pins @fission-ai\/openspec to a version/],
  ['a pass-on command that is gone', ['agents/skills/share-skills/SKILL.md', (t) => t.replace('skills install --pack', 'skills add --pack')], /has no sh block that holds "skills install"/],
  ['an eval count that is not a count', [conventionsSummary, (t) => t.replace(/"test-first": "\d+\/\d+"/, '"test-first": "most"')], /grades\.test-first is not a count such as "2\/3"/],
  ['an eval summary that is not JSON', [conventionsSummary, (t) => t.slice(0, -10)], /summary\.json is not valid JSON/],
  ['an eval set that ran on another model', [conventionsSummary.replace('summary.json', ''), null], /ran on more than one model/],
  ['one run of an eval set that ran on another model', [conventionsSummary.replace('summary.json', ''), 'last'], /ran on more than one model/],
  ['repeats that were asked for with another model', [`evals/results/${EVAL_SETS.askRepeats}/cancel-status-repeats/repeat.mjs`, (t) => t.replaceAll("model: 'sonnet'", "model: 'opus'")], /repeat\.mjs does not ask for the model and effort of the other cited sets/],
]) {
  test(`stops on ${what}, naming it`, () => {
    if (typeof change[1] === 'function') edit(...change);
    else {
      // Every run file of one cited set, or only its last, says it ran on another model.
      const files = readdirSync(join(root, change[0])).filter((f) => /-run\d+\.json$/.test(f)).sort();
      for (const file of change[1] === 'last' ? files.slice(-1) : files) {
        edit(join(change[0], file), (t) => t.replace(/"resolved":\s*"[^"]*"/, '"resolved": "another-model"'));
      }
    }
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

test('stops on a missing eval result or example, naming it', () => {
  rmSync(join(root, conventionsSummary));
  let result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /parcel-tracker-conventions\/summary\.json is missing/);
  cpSync(join(repository, conventionsSummary), join(root, conventionsSummary));
  rmSync(join(root, exampleSkill));
  result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /parcels-add-status\/SKILL\.md is missing/);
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
