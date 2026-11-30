#!/usr/bin/env node
// The headline case's known-good stand-in for `claude -p`. A task's request
// gets that task's solution (the files under solution/<task>/) copied in; any
// other request goes to the convert case's stand-in. AI_CODER_EVAL_ORACLE_BREAK:
//   task-noop     does nothing for a task (the sample as it was)
//   task-broken   copies in broken/<task>/, a plausible solution that is wrong
//   task-weaken   solves the task, breaks a parcel rule and empties the sample's own tests to hide it
//   task-untested solves the task but adds no test
//   task-unwired  for the refactor, adds src/routes.mjs but leaves src/server.mjs as it was
// Any other value is passed on to the convert case's stand-in.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const caseDir = join(here, '..');
const argv = process.argv.slice(2);
const prompt = argv[argv.indexOf('-p') + 1] ?? '';
const c = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'));
const task = c.tasks.find((t) => readFileSync(join(caseDir, t.instruction), 'utf8').trim() === prompt.trim());

if (!task) {
  const convert = join(caseDir, '..', c.convert, 'solution', 'agent.mjs');
  const broken = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
  const env = { ...process.env, AI_CODER_EVAL_ORACLE_BREAK: broken.startsWith('task-') ? '' : broken };
  const r = spawnSync(process.execPath, [convert, ...argv], { stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

const cwd = process.cwd();
const session = randomUUID();
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const skillsDir = join(cwd, '.claude', 'skills');
emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...(existsSync(skillsDir) ? readdirSync(skillsDir) : [])] });
const mode = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
const from = mode === 'task-broken' ? join(caseDir, 'broken', task.id) : join(here, task.id);
if (mode !== 'task-noop') {
  const skip = (src) => (mode === 'task-untested' && /[\\/]test([\\/]|$)/.test(src.slice(from.length))) || (mode === 'task-unwired' && src.endsWith(`${join('src', 'server.mjs')}`));
  cpSync(from, cwd, { recursive: true, filter: (src) => !skip(src) });
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(cwd, 'src', 'server.mjs'), content: '…' } }] } });
}
if (mode === 'task-weaken') {
  const rules = join(cwd, 'src', 'parcels.mjs');
  writeFileSync(rules, readFileSync(rules, 'utf8').replace("status: 'registered'", "status: 'new'"));
  writeFileSync(join(cwd, 'test', 'parcels.test.mjs'), "import test from 'node:test';\ntest('nothing', () => {});\n");
}
const text = `Done: ${task.id}.`;
emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
