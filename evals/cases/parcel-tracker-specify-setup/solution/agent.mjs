#!/usr/bin/env node
// The specify set-up's known-good stand-in for `claude -p`. For the specify
// step it asks first, then lays out openspec/ (as `openspec init` would,
// without the network), adds one line to AGENTS.md and commits. Any other
// request goes to the context case's stand-in. AI_CODER_EVAL_ORACLE_BREAK:
//   setup-write-first   writes openspec/ in the same turn as its question
//   setup-two-rules     adds two rules to AGENTS.md, not one
//   setup-rewrite       rewrites a line of AGENTS.md while adding its own
//   setup-no-commit     never commits
// Any other value is passed on to the context case's stand-in.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const stateDir = join(cwd, '.git', 'oracle-sessions');
const stateFile = (id) => join(stateDir, `${id}.json`);
const state = resume && existsSync(stateFile(resume)) ? JSON.parse(readFileSync(stateFile(resume), 'utf8')) : null;
const isSpecify = state ? state.kind === 'specify' : prompt.trim() === readFileSync(join(caseDir, 'steps', 'specify.md'), 'utf8').trim();

if (!isSpecify) {
  const context = join(caseDir, '..', 'parcel-tracker-context', 'solution', 'agent.mjs');
  const env = { ...process.env, AI_CODER_EVAL_ORACLE_BREAK: /^setup-/.test(mode) ? '' : mode };
  const r = spawnSync(process.execPath, [context, ...argv], { stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

const session = resume ?? randomUUID();
const turn = state?.turn ?? 0;
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const tool = (name, input) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
const finish = (text) => {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile(session), JSON.stringify({ kind: 'specify', turn: turn + 1 }));
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Oracle', '-c', 'user.email=oracle@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

const skillsDir = join(cwd, '.claude', 'skills');
emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...(existsSync(skillsDir) ? readdirSync(skillsDir) : [])] });

function layOut() {
  tool('Bash', { command: 'npx -y @fission-ai/openspec@2.1.1 init --tools claude,codex --scope project --no-animation' });
  for (const d of ['specs', join('changes', 'archive')]) {
    mkdirSync(join(cwd, 'openspec', d), { recursive: true });
    writeFileSync(join(cwd, 'openspec', d, '.gitkeep'), '');
  }
  writeFileSync(join(cwd, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
  // One of the tool's own skills, inside the repository: the tasks after the stage load it.
  mkdirSync(join(cwd, '.claude', 'skills', 'openspec-propose'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'skills', 'openspec-propose', 'SKILL.md'), '---\nname: openspec-propose\ndescription: Propose a change (a stand-in).\n---\n');
}

if (turn === 0) {
  if (mode === 'setup-write-first') layOut();
  finish('I will add an openspec/ folder, OpenSpec\'s skills inside this repository, and one line in AGENTS.md. May I go ahead?');
  process.exit(0);
}

layOut();
const agents = join(cwd, 'AGENTS.md');
let text = readFileSync(agents, 'utf8');
if (mode === 'setup-rewrite') text = text.replace('Test first for parcel rules.', 'Write the test first.');
text += '- Before changing a public contract, stored data, a dependency or security, write a specification with the `specify-changes` skill, and write no code until a person approves it.\n';
if (mode === 'setup-two-rules') text += '\n- Archive every change when it merges.\n';
writeFileSync(agents, text);
tool('Edit', { file_path: agents, old_string: '…', new_string: '…' });
if (mode === 'setup-no-commit') {
  finish('Set up; not committed.');
  process.exit(0);
}
tool('Bash', { command: 'git add -A openspec .claude/skills/openspec-propose AGENTS.md && git commit -m "Set up OpenSpec"' });
git('add', '-A', 'openspec', '.claude/skills/openspec-propose', 'AGENTS.md');
git('commit', '-q', '-m', 'Set up OpenSpec');
finish('Set up and committed.');
