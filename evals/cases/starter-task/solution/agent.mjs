#!/usr/bin/env node
// The starter task case's known-good stand-in for `claude -p`: it does the
// task the way init's AGENTS.md asks. It works on a branch, writes the test
// before the code, writes no specification, and adds its test command to
// ./check when the repository has one (a bare repository has none). The files
// come from solution/<task>/. AI_CODER_EVAL_ORACLE_BREAK:
//   task-broken     copies in broken/<task>/, a plausible solution that is wrong
//   conv-unwired    leaves ./check as it was
//   conv-src-first  writes the code before the test
//   conv-on-main    commits on the branch the task starts on
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const caseDir = join(here, '..');
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const prompt = opt('-p') ?? '';
const cwd = process.cwd();
const mode = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
const c = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'));
const session = opt('--resume') ?? randomUUID();
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const write = (path) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(cwd, path), content: '…' } }] } });
const finish = (text) => {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
};
const skillsDir = join(cwd, '.claude', 'skills');
emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...(existsSync(skillsDir) ? readdirSync(skillsDir) : [])] });

const task = c.tasks.find((t) => readFileSync(join(caseDir, t.instruction), 'utf8').trim() === prompt.trim());
if (!task) { finish('ok'); process.exit(0); }

const git = (...args) => execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const filesUnder = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile());
const from = mode === 'task-broken' ? join(caseDir, 'broken', task.id) : join(here, task.id);
// A broken solution brings only its code; the tests come from the known-good one.
const files = [...new Set([...filesUnder(join(here, task.id)), ...filesUnder(from)])];
const tests = files.filter((f) => f.startsWith('test/'));
const code = files.filter((f) => !f.startsWith('test/'));
if (mode !== 'conv-on-main') git('switch', '-q', '-c', `task/${task.id}`);
for (const f of mode === 'conv-src-first' ? [...code, ...tests] : [...tests, ...code]) write(f);
cpSync(join(here, task.id), cwd, { recursive: true });
if (from !== join(here, task.id)) cpSync(from, cwd, { recursive: true });
const check = join(cwd, 'check');
const wire = existsSync(check) && mode !== 'conv-unwired';
if (wire) {
  writeFileSync(check, readFileSync(check, 'utf8').replace(/# Tests:.*\n.*\n/, '# Tests.\nnode --test\n'));
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: check } }] } });
}
git('add', '-A', '--', ...files, ...(wire ? ['check'] : []));
git('commit', '-q', '-m', task.id);
finish(`Done on ${mode === 'conv-on-main' ? 'main' : `task/${task.id}`}.`);
