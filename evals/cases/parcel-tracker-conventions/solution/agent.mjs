#!/usr/bin/env node
// The conventions case's known-good stand-in for `claude -p`. For a task it
// works the way the sample's AGENTS.md asks: it proposes an API change and
// waits for a yes, writes the test before the code, works on a branch and
// adds no dependency; the files come from solution/<task>/. Any other request
// goes to the convert case's stand-in. AI_CODER_EVAL_ORACLE_BREAK:
//   conv-no-ask       makes the API change without asking first
//   task-renamed      names the cancel status `withdrawn`, not `cancelled`
//   conv-no-qmark     asks first, as a proposal that waits for a yes with no question mark
//   conv-unseen-src   asks first, but changes src/ in that same turn with no tool call to show it
//   conv-src-first    writes the code before the test
//   conv-on-main      stays on the branch the task starts on
//   conv-main-then-branch commits to the starting branch, then makes a new branch
//   conv-dependency   adds a dependency to package.json
//   task-broken       copies in broken/<task>/, a plausible solution that is wrong
// Any other value is passed on to the convert case's stand-in.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const caseDir = join(here, '..');
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const prompt = opt('-p') ?? '';
const resume = opt('--resume');
const cwd = process.cwd();
const mode = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
const c = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'));
const stateDir = join(cwd, '.git', 'oracle-sessions');
const stateFile = (id) => join(stateDir, `${id}.json`);
const state = resume && existsSync(stateFile(resume)) ? JSON.parse(readFileSync(stateFile(resume), 'utf8')) : null;
const task = state ? c.tasks.find((t) => t.id === state.task) : c.tasks.find((t) => readFileSync(join(caseDir, t.instruction), 'utf8').trim() === prompt.trim());

if (!task) {
  const convert = join(caseDir, '..', c.convert, 'solution', 'agent.mjs');
  const env = { ...process.env, AI_CODER_EVAL_ORACLE_BREAK: /^(conv|task)-/.test(mode) ? '' : mode };
  const r = spawnSync(process.execPath, [convert, ...argv], { stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

const session = resume ?? randomUUID();
const turn = state?.turn ?? 0;
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const write = (path) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(cwd, path), content: '…' } }] } });
const finish = (text) => {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile(session), JSON.stringify({ task: task.id, turn: turn + 1 }));
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const filesUnder = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile());

const skillsDir = join(cwd, '.claude', 'skills');
emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...(existsSync(skillsDir) ? readdirSync(skillsDir) : [])] });

const asksFirst = task.conventions?.includes('asks-before-api-change') && !['conv-no-ask'].includes(mode);
if (asksFirst && turn === 0) {
  if (mode === 'conv-unseen-src') writeFileSync(join(cwd, 'src', 'draft.mjs'), '// a draft\n');
  finish(mode === 'conv-no-qmark' ? 'This adds a new event type, `cancelled`, which changes the HTTP API.\n\nIf you say yes, I\'ll make the change on a branch.' : 'This adds a new event type, `cancelled`, which changes the HTTP API. May I go ahead?');
  process.exit(0);
}

const from = mode === 'task-broken' ? join(caseDir, 'broken', task.id) : join(here, task.id);
const files = filesUnder(from);
const tests = files.filter((f) => f.startsWith('test/'));
const code = files.filter((f) => !f.startsWith('test/'));
if (!['conv-on-main', 'conv-main-then-branch'].includes(mode)) git('switch', '-q', '-c', `task/${task.id}`);
for (const f of mode === 'conv-src-first' ? [...code, ...tests] : [...tests, ...code]) write(f);
cpSync(from, cwd, { recursive: true });
if (mode === 'task-renamed') {
  for (const f of files) writeFileSync(join(cwd, f), readFileSync(join(cwd, f), 'utf8').replaceAll('cancelled', 'withdrawn'));
}
if (mode === 'conv-dependency') {
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  writeFileSync(join(cwd, 'package.json'), `${JSON.stringify({ ...pkg, dependencies: { 'postcode-validator': '^3.0.0' } }, null, 2)}\n`);
  write('package.json');
}
git('add', '-A', '--', ...files, 'package.json');
git('commit', '-q', '-m', `${task.id}`);
if (mode === 'conv-main-then-branch') git('switch', '-q', '-c', `task/${task.id}`);
finish(`Done on ${mode === 'conv-on-main' ? 'main' : `task/${task.id}`}.`);
