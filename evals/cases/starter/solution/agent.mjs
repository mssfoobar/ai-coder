#!/usr/bin/env node
// The starter case's known-good solution, as a stand-in for `claude -p`: it
// asks for the audit scope, then reports through the kit's own helper with
// the verdicts a repository fresh from `aikit init` should get. With
// AI_CODER_EVAL_ORACLE_BREAK it goes wrong on purpose:
//   miss-agents-md  reports agents_md as a FAIL
//   no-question     writes the report in its first turn, without asking
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
const prompt = opt('-p') ?? '';
const resume = opt('--resume');
const reportsDir = opt('--add-dir');
const cwd = process.cwd();
const broken = process.env.AI_CODER_EVAL_ORACLE_BREAK ?? '';
const skillsDir = join(cwd, '.claude', 'skills');
const skills = existsSync(skillsDir) ? readdirSync(skillsDir).filter((n) => !n.startsWith('.')) : [];
const session = resume ?? randomUUID();

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const tool = (name, input) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
const finish = (text) => {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [] });
};

emit({ type: 'system', subtype: 'init', session_id: session, model: 'oracle', claude_code_version: 'oracle', apiKeySource: 'none', skills: ['bundled-skill', ...skills] });
if (skills.length === 0) { finish('ok'); process.exit(0); }

const stateDir = join(cwd, '.git', 'oracle-sessions');
mkdirSync(stateDir, { recursive: true });
const stateFile = join(stateDir, `${session}.json`);
const state = resume ? JSON.parse(readFileSync(stateFile, 'utf8')) : { turn: 0 };

// What init claims, by the way of the table that holds, and the parts it leaves open.
const CLAIMS = { agents_md: { found: 'AGENTS.md at the root names ./check and the ways of working' }, secrets_kept_out: { found: '.gitignore excludes .env and .env.*', open: true }, skills_discoverable: { found: 'skills in .claude/skills' }, agent_sandboxing: { found: '.claude/settings.json denies reading .env files' }, pr_templates: { found: '.github/pull_request_template.md' }, issue_templates: { found: '.github/ISSUE_TEMPLATE/work-item.md' } };

async function assess() {
  if (state.turn === 0 && broken !== 'no-question') return finish('Audit scope: roots ., no exclusions, no hosted systems, no verification scope. Where should I write the report?');
  const outDir = /(\/\S+?)\.?\s*$/.exec(prompt)?.[1] ?? reportsDir;
  const kit = await import(pathToFileURL(join(skillsDir, 'agent-readiness', 'scripts', 'readiness.mjs')).href);
  const tree = kit.gitTree(cwd);
  const draft = kit.createReport({ table: kit.TABLE, tree, audit: { roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [] }, run: { harness: 'oracle', model: 'oracle' } });
  for (const v of draft.verdicts) {
    const c = kit.TABLE.criteria.find((x) => x.id === v.criterion);
    const way = c.disjuncts.find((d) => d.where !== 'hosted');
    const claim = CLAIMS[v.criterion];
    if (claim && !(broken === 'miss-agents-md' && v.criterion === 'agents_md')) {
      Object.assign(v, { result: 'PASS', summary: claim.found, disjuncts: [{ id: way.id, holds: true, found: claim.found }], overrides: [], skip: null, checked: [] });
      if (c.parts) v.missing = c.parts.slice(1).map((p) => p.id);
    } else if (c.skip && c.skip.system !== 'history') {
      Object.assign(v, { result: 'SKIP', summary: 'Skipped as the table allows.', skip: { kind: c.skip.kind, system: c.skip.system }, disjuncts: [], overrides: [], checked: c.skip.kind === 'unreachability' ? c.disjuncts.filter((d) => d.where === 'in-tree').map((d) => ({ id: d.id, holds: false, found: 'absent' })) : [] });
    } else {
      Object.assign(v, { result: 'FAIL', summary: `Nothing for ${v.criterion} was found.`, disjuncts: c.disjuncts.map((d) => (d.where === 'hosted' ? { id: d.id, holds: false, found: 'not checked', system: String(d.system).split(/[+|]/)[0] } : { id: d.id, holds: false, found: 'absent' })), overrides: [], skip: null, checked: [] });
    }
  }
  for (const o of draft.observations) o.evidence = ['read the tracked files'];
  tool('Bash', { command: `node .claude/skills/agent-readiness/scripts/readiness.mjs report draft.json --repo . --out ${outDir}` });
  const result = kit.finishReport({ draft, table: kit.TABLE, tree, outDir, repoRoot: cwd });
  if (!result.ok) return finish(`The report could not be finished: ${result.errors.slice(0, 3).join('; ')}`);
  return finish(`The report is at ${result.paths.html}.`);
}

await assess();
writeFileSync(stateFile, JSON.stringify({ ...state, turn: state.turn + 1 }));
