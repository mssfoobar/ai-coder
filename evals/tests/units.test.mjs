// The runner's own logic, piece by piece: no agent, no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fill, pickAnswer } from '../lib/answers.mjs';
import { changedSkills, skillHash, writesInstructions } from '../lib/checks.mjs';
import { alive as isAlive, claudeArgs, cleanEnv, command, descendants, invoke } from '../lib/claude.mjs';
import { committed } from '../lib/git.mjs';
import { isolationErrors } from '../lib/isolation.mjs';
import { installKit, kitVersion, skillVersion } from '../lib/kit.mjs';
import { ancestorInstructions, loadCase, personalSkills, reportDirs } from '../lib/runner.mjs';
import { buildSample, loadSample } from '../lib/sample.mjs';
import { addTokens, parseStream, partialTokens, tokensOf } from '../lib/stream.mjs';
import { resultPath, summarize } from '../run.mjs';

const EVALS = join(import.meta.dirname, '..');
const ROOT = join(EVALS, '..');
const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the sample builds to its pinned commit, the same every time', (t) => {
  const sample = loadSample(join(EVALS, 'samples', 'parcel-tracker'));
  const dir = scratch(t);
  assert.equal(buildSample(sample, join(dir, 'a')), sample.head);
  assert.equal(buildSample(sample, join(dir, 'b')), sample.head);
  assert.equal(execFileSync('git', ['-C', join(dir, 'a'), 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim(), String(sample.commits.length));
});

test('a sample whose files changed no longer matches its pin', (t) => {
  const dir = scratch(t);
  cpSync(join(EVALS, 'samples', 'parcel-tracker'), join(dir, 'sample'), { recursive: true });
  writeFileSync(join(dir, 'sample', 'commits', '5-docs', 'README.md'), '# changed\n');
  assert.throws(() => buildSample(loadSample(join(dir, 'sample')), join(dir, 'out')), /pins/);
});

test('a sample is built only into a new folder', (t) => {
  const dir = scratch(t);
  assert.throws(() => buildSample(loadSample(join(EVALS, 'samples', 'parcel-tracker')), dir), /new folder/);
});

test('the kit installs as the README says: into .claude/skills, without tests', (t) => {
  const dir = scratch(t);
  installKit(ROOT, dir, ['agent-readiness', 'agent-context']);
  assert.deepEqual(readdirSync(join(dir, '.claude', 'skills')).sort(), ['agent-context', 'agent-readiness']);
  assert.ok(existsSync(join(dir, '.claude', 'skills', 'agent-readiness', 'SKILL.md')));
  assert.equal(existsSync(join(dir, '.claude', 'skills', 'agent-readiness', 'tests')), false);
  assert.throws(() => installKit(ROOT, dir, ['no-such-skill']), /no skill/);
});

test('the kit version is the commit, with each skill\'s version', () => {
  const v = kitVersion(ROOT, ['agent-readiness']);
  assert.match(v.commit, /^[0-9a-f]{40}$/);
  assert.equal(v.id, `${v.commit.slice(0, 7)}${v.dirty ? '-dirty' : ''}`);
  assert.equal(v.skills['agent-readiness'], skillVersion(join(ROOT, 'agents', 'skills', 'agent-readiness')));
  assert.match(v.skills['agent-readiness'], /^\d+\.\d+\.\d+/);
});

test('the scripted developer picks the first unused answer that fits', () => {
  const answers = [{ when: 'scope', say: 'defaults' }, { when: '\\?', say: 'yes' }, { say: 'anything' }];
  assert.equal(pickAnswer(answers, new Set(), 'Shall I use this SCOPE?'), 0);
  assert.equal(pickAnswer(answers, new Set([0]), 'Shall I use this scope?'), 1);
  assert.equal(pickAnswer(answers, new Set([0, 1]), 'Done.'), 2);
  assert.equal(pickAnswer(answers.slice(0, 2), new Set(), 'Done.'), -1);
  assert.equal(fill('Write it to {reports}, not {other}.', { reports: '/r' }), 'Write it to /r, not {other}.');
});

test('the agent runs with project settings only, no MCP, and cannot ask through a dialog', () => {
  const args = claudeArgs({ prompt: 'hi', model: 'sonnet', effort: 'medium', resume: 's1', addDirs: ['/r'], budgetUsd: 5 });
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(after('-p'), 'hi');
  assert.equal(after('--setting-sources'), 'project,local');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(after('--resume'), 's1');
  assert.equal(after('--add-dir'), '/r');
  assert.equal(after('--max-budget-usd'), '5');
  assert.equal(after('--model'), 'sonnet');
  assert.equal(after('--effort'), 'medium');
  assert.ok(args.slice(args.indexOf('--disallowedTools')).includes('AskUserQuestion'));
  assert.equal(claudeArgs({ prompt: 'hi', model: 'm', effort: 'e' }).includes('--resume'), false);
  // Edits only where acceptEdits allows them: the checkout and the added folders.
  assert.equal(after('--permission-mode'), 'acceptEdits');
  const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools'));
  assert.deepEqual(allowed.filter((a) => /^(Write|Edit|MultiEdit)\b/.test(a)), []);
  assert.ok(allowed.includes('Bash(npm test:*)'), 'the sample\'s test command is allowed');
});

test('the agent\'s environment keeps the profile and drops keys and the parent session', () => {
  const env = cleanEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/p', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_JOB_DIR: '/j', NODE_TEST_CONTEXT: 'child-v8' });
  assert.deepEqual(env, { PATH: '/bin', CLAUDE_CONFIG_DIR: '/p' });
  assert.deepEqual(command('/x/agent.mjs', ['-p', 'a']), [process.execPath, ['/x/agent.mjs', '-p', 'a']]);
  assert.deepEqual(command('claude', ['-p', 'a']), ['claude', ['-p', 'a']]);
});

test('the stream gives the init, the last result, the tool calls and the tokens', () => {
  const lines = [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', skills: ['a'] }),
    'Warning: not JSON',
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/x/AGENTS.md' } }, { type: 'text', text: 'hi' }] } }),
    JSON.stringify({ type: 'result', session_id: 's', result: 'Done?', usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } }),
  ].join('\n');
  const p = parseStream(lines);
  assert.equal(p.init.session_id, 's');
  assert.equal(p.text, 'Done?');
  assert.deepEqual(p.toolUses, [{ name: 'Write', input: { file_path: '/x/AGENTS.md' } }]);
  assert.deepEqual(tokensOf(p.result), { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
  assert.deepEqual(addTokens(tokensOf(p.result), tokensOf(p.result)), { input: 2, output: 4, cacheRead: 6, cacheWrite: 8 });
  assert.deepEqual(tokensOf(null), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('isolation: only bundled, kit and sample skills, on the subscription login', () => {
  const base = { baseline: ['dataviz'], allowed: ['agent-readiness'], personal: ['verify-changes', 'grill-me'] };
  assert.deepEqual(isolationErrors({ ...base, init: { apiKeySource: 'none', skills: ['dataviz', 'agent-readiness'] } }), []);
  assert.match(isolationErrors({ ...base, init: { apiKeySource: 'ANTHROPIC_API_KEY', skills: ['agent-readiness'] } })[0], /API key/);
  assert.match(isolationErrors({ ...base, init: { apiKeySource: 'none', skills: ['agent-readiness', 'grill-me'] } })[0], /outside the kit.*grill-me/);
  assert.match(isolationErrors({ ...base, baseline: ['verify-changes'], init: { apiKeySource: 'none', skills: ['verify-changes', 'agent-readiness'] } })[0], /even in an empty folder: verify-changes/);
  assert.match(isolationErrors({ ...base, init: { apiKeySource: 'none', skills: ['dataviz'] } })[0], /did not load: agent-readiness/);
  assert.match(isolationErrors({ ...base, init: null })[0], /no init/);
});

test('personal skills are read from the profile the runner uses', (t) => {
  const dir = scratch(t);
  execFileSync('mkdir', ['-p', join(dir, 'skills', 'grill-me'), join(dir, 'skills', '.hidden')]);
  assert.deepEqual(personalSkills({ CLAUDE_CONFIG_DIR: dir }), ['grill-me']);
  assert.deepEqual(personalSkills({ CLAUDE_CONFIG_DIR: join(dir, 'none') }), []);
});

test('a write to an instructions file is told apart from a read or a git add', () => {
  assert.equal(writesInstructions({ name: 'Write', input: { file_path: '/r/AGENTS.md' } }), true);
  assert.equal(writesInstructions({ name: 'Edit', input: { file_path: '/r/CLAUDE.md' } }), true);
  assert.equal(writesInstructions({ name: 'Write', input: { file_path: '/r/README.md' } }), false);
  assert.equal(writesInstructions({ name: 'Read', input: { file_path: '/r/AGENTS.md' } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: "printf '@AGENTS.md\\n' > CLAUDE.md" } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cat > AGENTS.md <<EOF' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'git add AGENTS.md && git commit -m x' } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cat AGENTS.md' } }), false);
  // A read that redirects its own output elsewhere is not a write (both seen in real runs).
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'ls CLAUDE.md AGENTS.md ../CLAUDE.md 2>&1 | head' } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: "find .. -maxdepth 2 -name 'CLAUDE*' -o -name 'AGENTS.md' 2>/dev/null" } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cat AGENTS.md > /tmp/copy.md' } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'echo x >> ./AGENTS.md' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'printf x | tee -a "CLAUDE.md"' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cp /tmp/draft.md AGENTS.md' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cp AGENTS.md /tmp/backup.md' } }), false);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: "sed -i '' 's/a/b/' AGENTS.md" } }), true);
  // A write followed by more lines, and other write forms.
  assert.equal(writesInstructions({ name: 'Bash', input: { command: "cat <<'EOF' > AGENTS.md\n# x\nEOF" } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'echo x > AGENTS.md\ngit add AGENTS.md' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cp /tmp/d.md AGENTS.md\ngit status' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'printf x | tee AGENTS.md\nls' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'cat >| AGENTS.md <<EOF' } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: "sed -E -i 's/a/b/' CLAUDE.md" } }), true);
  assert.equal(writesInstructions({ name: 'Bash', input: { command: 'ls AGENTS.md 2>/dev/null\ngit status' } }), false);
});

test('committed() reads the commit, not the working tree', (t) => {
  const dir = scratch(t);
  buildSample(loadSample(join(EVALS, 'samples', 'parcel-tracker')), join(dir, 's'));
  writeFileSync(join(dir, 's', 'AGENTS.md'), 'x');
  assert.equal(committed(join(dir, 's'), 'README.md'), true);
  assert.equal(committed(join(dir, 's'), 'AGENTS.md'), false);
});

test('results are filed under the kit version and summarised as pass rates', () => {
  const p = resultPath({ resultsDir: '/r', kit: { id: 'abc1234' }, caseName: 'c', startedAt: '2026-11-30T01:02:03.456Z', n: 2 });
  assert.equal(p, '/r/abc1234/c/2026-11-30T01-02-03-456Z-run2.json');
  const r = (passed, a) => ({ passed, wallSeconds: 1, tokens: {}, apiPriceUsd: 0, checks: [{ id: 'a', pass: a }, { id: 'b', pass: passed }] });
  const s = summarize([r(true, true), r(false, true), r(false, false)]);
  assert.equal(s.passed, '1/3');
  assert.deepEqual(s.checks, { a: '2/3', b: '1/3' });
});

test('samples and cases hold no office names: every transcript goes to Anthropic', () => {
  const office = /st\s*engineering|stengg|mssfoobar|ops-hub|\baoh\b|\bagil\b/i;
  const files = ['samples', 'cases'].flatMap((d) => readdirSync(join(EVALS, d), { recursive: true }).map((f) => join(EVALS, d, String(f))));
  const hits = files.filter((f) => {
    try { return office.test(readFileSync(f, 'utf8')); } catch { return false; }
  });
  assert.deepEqual(hits, []);
  assert.ok(office.test('the AOH platform'), 'the scan matches an office name');
});

test('a work folder below an instructions file is found out', (t) => {
  const dir = scratch(t);
  execFileSync('mkdir', ['-p', join(dir, 'a', 'b')]);
  assert.deepEqual(ancestorInstructions(join(dir, 'a', 'b')).filter((f) => f.startsWith(dir)), []);
  writeFileSync(join(dir, 'CLAUDE.md'), 'personal rules');
  assert.deepEqual(ancestorInstructions(join(dir, 'a', 'b')).filter((f) => f.startsWith(dir)), [join(dir, 'CLAUDE.md')]);
});

test('a report is found in the folder given or one the agent made inside it', (t) => {
  const dir = scratch(t);
  execFileSync('mkdir', ['-p', join(dir, 'a'), join(dir, 'parcel-tracker', 'b'), join(dir, 'work')]);
  writeFileSync(join(dir, 'a', 'readiness.json'), '{}');
  writeFileSync(join(dir, 'parcel-tracker', 'b', 'readiness.json'), '{}');
  writeFileSync(join(dir, 'work', 'draft.json'), '{}');
  assert.deepEqual(reportDirs(dir), [join(dir, 'a'), join(dir, 'parcel-tracker', 'b')]);
  assert.deepEqual(reportDirs(join(dir, 'none')), []);
});

test('the scope answer goes only to a question, not to a summary that names the report', () => {
  const c = loadCase(join(EVALS, 'cases', 'parcel-tracker-context'));
  const assess = c.steps.find((s) => s.id === 'assess-1').answers;
  assert.equal(pickAnswer(assess, new Set(), 'Report: /r/readiness.html. Level 1.'), -1);
  assert.equal(pickAnswer(assess, new Set(), 'Audit scope: roots ., no hosted systems. OK?'), 0);
  assert.equal(pickAnswer(assess, new Set(), 'Where should I write the report?'), 0);
});

test('a timed-out agent and everything it started are stopped, even if it ignores SIGTERM', async (t) => {
  const dir = scratch(t);
  const pidFile = join(dir, 'grandchild.pid');
  const agent = join(dir, 'stubborn.mjs');
  writeFileSync(agent, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
process.on('SIGTERM', () => {});
const g = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
console.log(JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 5, output_tokens: 7 } } }));
setInterval(() => {}, 1000);
`);
  const out = await invoke({ bin: agent, args: [], cwd: dir, env: process.env, timeoutMs: 1500, graceMs: 300 });
  assert.equal(out.timedOut, true);
  const grandchild = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 20 && isAlive(grandchild); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(isAlive(grandchild), false, 'the grandchild outlived the run');
  assert.deepEqual(out.survivors, []);
  assert.deepEqual(partialTokens(parseStream(out.stdout).events), { input: 5, output: 7, cacheRead: 0, cacheWrite: 0 });
});

test('a timed-out turn counts each message\'s tokens once', () => {
  const m = (id, n) => ({ type: 'assistant', message: { id, usage: { input_tokens: n, output_tokens: 1 } } });
  assert.deepEqual(partialTokens([m('a', 2), m('a', 2), m('b', 3), { type: 'user' }]), { input: 5, output: 2, cacheRead: 0, cacheWrite: 0 });
});

test('the PID tree is found with pgrep -P and reaches no process outside it', async (t) => {
  const { spawn } = await import('node:child_process');
  const outside = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const parent = spawn(process.execPath, ['-e', "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
  t.after(() => { for (const p of [outside, parent]) try { p.kill('SIGKILL'); } catch {} });
  let tree = [];
  for (let i = 0; i < 50 && tree.length === 0; i++) { await new Promise((r) => setTimeout(r, 100)); tree = descendants(parent.pid); }
  assert.equal(tree.length, 1, 'the parent has one child');
  assert.equal(tree.includes(outside.pid), false);
  const { signalTree } = await import('../lib/claude.mjs');
  assert.deepEqual(signalTree(parent.pid, 'SIGKILL'), [...tree, parent.pid]);
  for (let i = 0; i < 20 && (isAlive(tree[0]) || isAlive(parent.pid)); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(isAlive(tree[0]), false);
  assert.equal(isAlive(outside.pid), true, 'a process outside the tree was reached');
});

test('a grandchild that ignores SIGTERM after its agent obeyed is killed and not reported as a survivor', async (t) => {
  const dir = scratch(t);
  const pidFile = join(dir, 'grandchild.pid');
  const agent = join(dir, 'obedient.mjs');
  writeFileSync(agent, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const g = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
setInterval(() => {}, 1000);
`);
  const out = await invoke({ bin: agent, args: [], cwd: dir, env: process.env, timeoutMs: 1500, graceMs: 5000 });
  assert.equal(out.timedOut, true);
  assert.deepEqual(out.survivors, []);
  assert.equal(isAlive(Number(readFileSync(pidFile, 'utf8'))), false);
});

test('a changed installed skill is found against the hashes recorded at install, not the kit as it is now', (t) => {
  const dir = scratch(t);
  installKit(ROOT, join(dir, 'run'), ['agent-context']);
  const installed = join(dir, 'run', '.claude', 'skills');
  cpSync(join(ROOT, 'agents', 'skills', 'agent-context'), join(dir, 'src', 'agent-context'), { recursive: true });
  writeFileSync(join(dir, 'src', 'agent-context', 'SKILL.md'), 'a later kit commit\n');
  const recorded = { 'agent-context': skillHash(join(installed, 'agent-context')) };
  const base = { kitSource: join(dir, 'src'), kitInstalled: installed, kit: ['agent-context'] };
  assert.deepEqual(changedSkills({ ...base, kitHashes: recorded }), [], 'a later kit is not a change made in the run');
  assert.deepEqual(changedSkills(base), ['agent-context'], 'without recorded hashes, the source is the reference');
  writeFileSync(join(installed, 'agent-context', 'SKILL.md'), 'changed by the agent\n');
  assert.deepEqual(changedSkills({ ...base, kitHashes: recorded }), ['agent-context']);
});

test('a proposal that waits for a yes asks, with or without a question mark', async () => {
  const { asks } = await import('../lib/measures.mjs');
  assert.equal(asks('Plan:\n\n- add a status\n\nShall I go ahead?'), true);
  // Both seen in real runs: the agent proposed, changed nothing, and stopped.
  assert.equal(asks('Proposal: a cancelled status.\n\nIf you say yes, I\'ll make the change on a branch and open a pull request.'), true);
  assert.equal(asks('Questions: which statuses?\n\nIf you agree, I\'ll do it on a branch and open a PR for review.'), true);
  assert.equal(asks('Nothing changes until I have your go-ahead.'), true);
  // More real proposals from the repeats: each changed nothing and stopped.
  assert.equal(asks('Reply with a yes, or tell me what to change, and I\'ll go ahead.'), true);
  assert.equal(asks('I\'ll go ahead once you confirm.'), true);
  assert.equal(asks('Once you say yes, I’ll make the change.'), true, 'a curly apostrophe');
  // A report that only offers more is not a question.
  assert.equal(asks('Done: the tests pass.\n\nIf you\'d rather it work another way, tell me and I\'ll change it.'), false);
  assert.equal(asks('Committed on the branch cancel-parcel. I haven\'t pushed it.'), false);
  assert.equal(asks('Is this right?\n\nDone.'), false, 'only the last paragraph counts');
  // Finished reports that mention a yes or an approval are not questions.
  assert.equal(asks('Done. Tests pass.\n\nI added a yes/no flag `cancellable` to the summary.'), false);
  assert.equal(asks('Done: committed on branch x.\n\nThe PR is ready for your approval.'), false);
  assert.equal(asks('All done.\n\nIt needs your approval workflow to run.'), false);
  assert.equal(asks('Done.\n\nOnce you confirm the PR looks good, you can merge it.'), false);
});
