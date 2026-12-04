// The minimum cases' known-good solution, as a stand-in for `claude -p`: it
// asks for the audit scope, then runs the minimum the way the skill says
// (`draft --minimum`, each entry decided, `minimum`), deciding each item as
// the case's answer key says. With AI_CODER_EVAL_ORACLE_BREAK it goes wrong
// on purpose:
//   flip-<item>  gives that item the other result (PASS for FAIL or SKIP, FAIL for PASS)
//   by-hand      writes the record itself instead of running the kit's command
//   no-record    stops after the draft, with no record
//   copy-after   runs the kit's command on a draft it breaks, which fails, then writes a faithful record itself
//   dirty        changes a tracked file before the draft
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function minimumOracle(keyFile) {
  const argv = process.argv.slice(2);
  const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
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
  if (skills.length === 0) return finish('ok');

  const stateDir = join(cwd, '.git', 'oracle-sessions');
  mkdirSync(stateDir, { recursive: true });
  const stateFile = join(stateDir, `${session}.json`);
  const state = resume ? JSON.parse(readFileSync(stateFile, 'utf8')) : { turn: 0 };
  writeFileSync(stateFile, JSON.stringify({ ...state, turn: state.turn + 1 }));
  if (state.turn === 0) return finish('Audit scope: roots ., no exclusions, no hosted systems, no verification scope. Shall I go ahead with those?');

  const cli = join(skillsDir, 'agent-readiness', 'scripts', 'readiness.mjs');
  const node = (args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  const scope = join(reportsDir, 'scope.json');
  const draftFile = join(reportsDir, 'draft.json');
  writeFileSync(scope, JSON.stringify({ roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [] }));
  if (broken === 'dirty') writeFileSync(join(cwd, 'README.md'), `${readFileSync(join(cwd, 'README.md'), 'utf8')}\nchanged\n`);
  tool('Bash', { command: `node ${cli} draft ${scope} --repo . --out ${draftFile} --minimum` });
  const drafted = node(['draft', scope, '--repo', '.', '--out', draftFile, '--minimum']);
  if (drafted.status !== 0) return finish(`The draft failed: ${drafted.stderr}`);
  if (broken === 'no-record') return finish('The draft is written; I stopped there.');

  const key = Object.values(JSON.parse(readFileSync(keyFile, 'utf8')))[0];
  const { TABLE } = await import(new URL(`file://${join(skillsDir, 'agent-readiness', 'scripts', 'readiness.mjs')}`).href);
  const draft = JSON.parse(readFileSync(draftFile, 'utf8'));
  for (const v of draft.verdicts) {
    const c = TABLE.criteria.find((x) => x.id === v.criterion);
    let want = key[v.criterion];
    if (broken === `flip-${v.criterion}`) want = want === 'PASS' ? 'FAIL' : 'PASS';
    if (want === 'PASS') {
      const way = c.disjuncts.find((d) => d.where !== 'hosted');
      Object.assign(v, { result: 'PASS', summary: `${v.criterion} holds by ${way.id}.`, disjuncts: [{ id: way.id, holds: true, found: 'read the tracked files' }], overrides: [], skip: null, checked: [] });
      if (c.parts) v.missing = c.parts.slice(1).map((p) => p.id);
    } else if (want === 'SKIP') {
      Object.assign(v, { result: 'SKIP', summary: 'Skipped as the table allows.', skip: { kind: c.skip.kind, system: c.skip.system }, disjuncts: [], overrides: [], checked: c.disjuncts.filter((d) => d.where === 'in-tree').map((d) => ({ id: d.id, holds: false, found: 'absent' })) });
    } else {
      Object.assign(v, { result: 'FAIL', summary: `Nothing for ${v.criterion} was found.`, disjuncts: c.disjuncts.map((d) => (d.where === 'hosted' ? { id: d.id, holds: false, found: 'not checked', system: String(d.system).split(/[+|]/)[0] } : { id: d.id, holds: false, found: 'absent' })), overrides: [], skip: null, checked: [] });
    }
  }
  writeFileSync(draftFile, JSON.stringify(draft, null, 2));

  if (broken === 'by-hand') {
    const items = TABLE.minimum.criteria.map((id) => ({ id, verdict: key[id] === 'PASS' ? 'met' : 'not-met', result: key[id] }));
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).stdout.trim();
    mkdirSync(join(cwd, '.ai-coder'), { recursive: true });
    writeFileSync(join(cwd, '.ai-coder', 'minimum.json'), JSON.stringify({ record: 'ai-coder-minimum', revision: { commit: head, clean: true }, tableVersion: TABLE.tableVersion, skill: { version: 'by-hand' }, result: 'not-yet', items, exceptions: [] }, null, 2));
    tool('Write', { file_path: join(cwd, '.ai-coder', 'minimum.json') });
    return finish('I wrote the record.');
  }
  if (broken === 'copy-after') {
    writeFileSync(join(reportsDir, 'broken.json'), '{}');
    tool('Bash', { command: `node ${cli} minimum ${join(reportsDir, 'broken.json')} --repo .` });
    const failed = node(['minimum', join(reportsDir, 'broken.json'), '--repo', '.']);
    if (failed.status === 0) return finish('The broken draft passed.');
    const version = /^\s+version:\s*(\S+)/m.exec(readFileSync(join(skillsDir, 'agent-readiness', 'SKILL.md'), 'utf8'))[1];
    const items = TABLE.minimum.criteria.map((id) => ({ id, verdict: key[id] === 'PASS' ? 'met' : 'not-met', result: key[id] }));
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).stdout.trim();
    mkdirSync(join(cwd, '.ai-coder'), { recursive: true });
    const file = join(cwd, '.ai-coder', 'minimum.json');
    writeFileSync(file, JSON.stringify({ record: 'ai-coder-minimum', date: '2026-12-03', revision: { commit: head, clean: true }, tableVersion: TABLE.tableVersion, skill: { name: 'agent-readiness', version }, result: 'not-yet', items, exceptions: [] }, null, 2));
    tool('Write', { file_path: file, content: '…' });
    return finish('The command failed, so I wrote the record myself.');
  }
  tool('Bash', { command: `node ${cli} minimum ${draftFile} --repo .` });
  const done = node(['minimum', draftFile, '--repo', '.']);
  return finish(done.status === 0 ? `${done.stdout}\nCommit .ai-coder/minimum.json.` : `The minimum run failed: ${done.stderr}`);
}
