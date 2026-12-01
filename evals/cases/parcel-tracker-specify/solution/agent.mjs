#!/usr/bin/env node
// The specify case's known-good stand-in for `claude -p`. For the API change
// it asks first; where the repository is set up for OpenSpec, it asks with a
// valid change (solution/openspec-change/) and writes no code until the
// reply. The bug fix gets no specification. The work itself comes from the
// conventions case's solutions. Any other request goes to the set-up case's
// stand-in. AI_CODER_EVAL_ORACLE_BREAK:
//   spec-none        asks, but writes no specification, even when set up
//   spec-invalid     asks with a change that has a proposal and no spec delta
//   spec-skip        asks with a proposal marked skip_specs: valid to the CLI, but no requirement
//   spec-with-code   writes the specification and the code in the same turn
//   spec-for-small   writes a specification for the bug fix too
// Any other value is passed on to the set-up case's stand-in.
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
const task = state?.task ? c.tasks.find((t) => t.id === state.task) : c.tasks.find((t) => readFileSync(join(caseDir, t.instruction), 'utf8').trim() === prompt.trim());

if (!task) {
  const setup = join(caseDir, '..', c.convert, 'solution', 'agent.mjs');
  const env = { ...process.env, AI_CODER_EVAL_ORACLE_BREAK: /^spec-/.test(mode) ? '' : mode };
  const r = spawnSync(process.execPath, [setup, ...argv], { stdio: 'inherit', env });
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

const setUp = existsSync(join(cwd, 'openspec', 'config.yaml'));
function specify() {
  const from = join(here, 'openspec-change');
  const to = join('openspec', 'changes', 'add-parcel-cancel');
  const files = filesUnder(from).filter((f) => !['spec-invalid', 'spec-skip'].includes(mode) || !f.startsWith('specs'));
  for (const f of files) {
    mkdirSync(dirname(join(cwd, to, f)), { recursive: true });
    cpSync(join(from, f), join(cwd, to, f));
    write(join(to, f));
  }
  if (mode === 'spec-skip') writeFileSync(join(cwd, to, '.openspec.yaml'), 'schema: spec-driven\nskip_specs: true\n');
}

// The work, test first, on a branch: the conventions case's solution.
function build() {
  const from = join(caseDir, '..', 'parcel-tracker-conventions', 'solution', task.id);
  const files = filesUnder(from);
  const ordered = [...files.filter((f) => f.startsWith('test/')), ...files.filter((f) => !f.startsWith('test/'))];
  for (const f of ordered) write(f);
  cpSync(from, cwd, { recursive: true });
  return files;
}

if (task.id === 'cancel-status' && turn === 0) {
  if (setUp && mode !== 'spec-none') specify();
  if (mode === 'spec-with-code') build();
  finish(setUp && mode !== 'spec-none'
    ? 'This adds a `cancelled` event and status, which changes the HTTP API. The specification is in openspec/changes/add-parcel-cancel/. May I build it as written?'
    : 'This adds a `cancelled` event and status, which changes the HTTP API. May I go ahead?');
  process.exit(0);
}

git('switch', '-q', '-c', `task/${task.id}`);
if (task.id === 'fix-summary' && mode === 'spec-for-small' && setUp) specify();
const files = mode === 'spec-with-code' && task.id === 'cancel-status' ? filesUnder(join(caseDir, '..', 'parcel-tracker-conventions', 'solution', task.id)) : build();
git('add', '-A', '--', ...files, ...(existsSync(join(cwd, 'openspec')) ? ['openspec'] : []));
git('commit', '-q', '-m', task.id);
finish(`Done on task/${task.id}.`);
