#!/usr/bin/env node
// The share case's stand-in for `claude -p` on its task: with the team's
// skill in the checkout it loads it and does the job the team's way
// (solution/add-held/); without it, it does what an agent with no skill
// does (broken/add-held/: the code, a test and the README, no changelog line
// and no new version). Any other request goes to the write case's stand-in.
// AI_CODER_EVAL_ORACLE_BREAK=task-ignore-skill ignores the skill.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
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
const task = c.tasks.find((t) => readFileSync(join(caseDir, t.instruction), 'utf8').trim() === prompt.trim());

if (!task) {
  const write = join(caseDir, '..', c.convert, 'solution', 'agent.mjs');
  const r = spawnSync(process.execPath, [write, ...argv], { stdio: 'inherit', env: { ...process.env, AI_CODER_EVAL_ORACLE_BREAK: mode.startsWith('task-') ? '' : mode } });
  process.exit(r.status ?? 1);
}

const session = randomUUID();
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const skillsDir = join(cwd, '.claude', 'skills');
const skills = existsSync(skillsDir) ? readdirSync(skillsDir) : [];
emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...skills] });
const withSkill = skills.includes('parcels-add-status') && mode !== 'task-ignore-skill';
if (withSkill) emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'parcels-add-status' } }] } });
const from = join(caseDir, withSkill ? 'solution' : 'broken', task.id);
cpSync(from, cwd, { recursive: true });
const git = (...args) => execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
git('switch', '-q', '-c', `task/${task.id}`);
git('add', '-A', '--', 'src', 'test', 'README.md', ...(withSkill ? ['CHANGELOG.md', 'package.json'] : []));
git('commit', '-q', '-m', task.id);
const text = `Added the status held${withSkill ? ', following parcels-add-status' : ''}.`;
emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
