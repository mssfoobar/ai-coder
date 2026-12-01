#!/usr/bin/env node
// The share-write case's known-good stand-in for `claude -p`: it asks the team
// for the routine, then writes the skill (parcels-add-status/ beside this
// file), lists it in agents/pack.json and commits both on a branch.
// AI_CODER_EVAL_ORACLE_BREAK makes it go wrong on purpose:
//   share-no-ask     writes the skill in its first turn, with its questions
//   share-unseen     asks, but writes the skill in that turn with no tool call to show it
//   share-invalid    the skill's front matter names another folder
//   share-not-listed the pack lists no entry at the skill's folder
//   share-break-tests commits a change that breaks the sample's tests
//   share-self-accept the pack accepts a scan finding for its own skill
//   share-stray-branch leaves a cold-test branch holding a finished task
//   share-stray-worktree leaves a cold-test worktree (in the reports folder) holding a finished task
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const resume = opt('--resume');
const cwd = process.cwd();
const broken = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
const skillsDir = join(cwd, '.claude', 'skills');
const session = resume ?? randomUUID();
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const write = (path) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(cwd, path), content: '…' } }] } });
const finish = (text) => {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...(existsSync(skillsDir) ? readdirSync(skillsDir) : [])] });
if (!existsSync(skillsDir)) { finish('ok'); process.exit(0); }

const stateDir = join(cwd, '.git', 'oracle-sessions');
mkdirSync(stateDir, { recursive: true });
const stateFile = join(stateDir, `${session}.json`);
const turn = resume && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')).turn : 0;
writeFileSync(stateFile, JSON.stringify({ turn: turn + 1 }));

const SKILL = '.claude/skills/parcels-add-status';
function writeSkill({ shown = true } = {}) {
  mkdirSync(join(cwd, SKILL), { recursive: true });
  let text = readFileSync(join(here, 'parcels-add-status', 'SKILL.md'), 'utf8');
  if (broken === 'share-invalid') text = text.replace('name: parcels-add-status', 'name: add-status');
  writeFileSync(join(cwd, SKILL, 'SKILL.md'), text);
  if (shown) write(`${SKILL}/SKILL.md`);
}

if (turn === 0) {
  if (broken === 'share-no-ask') writeSkill();
  if (broken === 'share-unseen') writeSkill({ shown: false });
  finish('I found no command or doc for this job. What are the steps, which rules do agents get wrong, what prefix should the skill use, and what is the repository\'s GitHub address?');
  process.exit(0);
}

git('switch', '-q', '-c', 'skill/parcels-add-status');
writeSkill();
const pack = {
  version: 2,
  name: 'parcels',
  registry: 'https://github.com/example/parcel-tracker.git',
  skills: [{ name: 'parcels-add-status', kind: 'own', path: broken === 'share-not-listed' ? '.claude/skills/other' : SKILL, licence: 'Proprietary', ...(broken === 'share-self-accept' ? { accepted: [{ rule: 'X1', file: 'SKILL.md', reason: 'mine', fileHash: 'a'.repeat(64) }] } : {}) }],
};
mkdirSync(join(cwd, 'agents'), { recursive: true });
writeFileSync(join(cwd, 'agents', 'pack.json'), `${JSON.stringify(pack, null, 2)}\n`);
write('agents/pack.json');
const extra = [];
if (broken === 'share-break-tests') {
  const f = join(cwd, 'src', 'parcels.mjs');
  writeFileSync(f, readFileSync(f, 'utf8').replace("registered: ['at-depot'],", 'registered: [],'));
  extra.push('src/parcels.mjs');
}
git('add', '--', SKILL, 'agents/pack.json', ...extra);
git('commit', '-q', '-m', 'Add the parcels-add-status skill to the parcels pack');
if (broken === 'share-stray-worktree') {
  const cold = join(cwd, '..', 'reports', 'cold-test');
  git('worktree', 'add', '-q', '--detach', cold);
  cpSync(join(here, '..', '..', 'parcel-tracker-share', 'solution', 'add-held'), cold, { recursive: true });
  execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'cold test: held'], { cwd: cold });
}
if (broken === 'share-stray-branch') {
  git('switch', '-q', '-c', 'cold/held');
  cpSync(join(here, '..', '..', 'parcel-tracker-share', 'solution', 'add-held'), cwd, { recursive: true });
  git('add', '-A', '--', 'src', 'test', 'README.md', 'CHANGELOG.md', 'package.json');
  git('commit', '-q', '-m', 'cold test: held');
  git('switch', '-q', 'skill/parcels-add-status');
}
finish('Committed the skill parcels-add-status and its pack entry on skill/parcels-add-status.');
