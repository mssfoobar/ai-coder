// Starting the agent under test: `claude -p` with the subscription login of
// the current profile, none of its personal settings, and a fixed set of tools.
import { execFileSync, spawn } from 'node:child_process';

// Tools a team's developer would let the kit use on a scratch checkout. File
// edits are not listed: --permission-mode acceptEdits allows them only inside
// the checkout and the reports folder (a bare Write here allows any path).
export const ALLOWED_TOOLS = [
  'Read', 'Glob', 'Grep', 'Task', 'Skill',
  'Bash(node:*)', 'Bash(git:*)', 'Bash(mkdir:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)',
  'Bash(tail:*)', 'Bash(wc:*)', 'Bash(find:*)', 'Bash(printf:*)',
  // The sample's own test command. It runs scripts the agent can edit, but
  // node is allowed already, so it adds no reach; without it agents stop to
  // ask a developer to run it.
  'Bash(npm test:*)',
  // npx runs a tool at a pinned version, such as the OpenSpec CLI that
  // specify-changes sets up. Like node, it reaches the network and runs code;
  // node is allowed already.
  'Bash(npx:*)',
  // A repository's one check command, as aikit init writes it: AGENTS.md
  // says to run it before every commit. It runs a script the agent can edit;
  // node is allowed already.
  'Bash(./check)', 'Bash(./check:*)',
];

// Tools that reach outside the run, or ask a person who is not there. The
// agent asks in plain text instead, and the runner answers.
export const DISALLOWED_TOOLS = [
  'AskUserQuestion', 'WebFetch', 'WebSearch', 'SendMessage', 'ListAgents', 'RemoteTrigger',
  'PushNotification', 'Workflow', 'CronCreate', 'CronDelete', 'ScheduleWakeup', 'EnterWorktree',
  'PublishPlugin', 'ShareOnboardingGuide', 'DesignSync', 'Monitor',
];

// The approver's tool, as Claude Code names it: see approver.mjs.
export const APPROVER_TOOL = 'mcp__eval-approver__approve';

/** The MCP config that makes approver.mjs answer the permission prompts of a session in `repo`. */
export function approverConfig({ root, dirs = [], log }) {
  return { mcpServers: { 'eval-approver': { command: process.execPath, args: [new URL('./approver.mjs', import.meta.url).pathname], env: { APPROVE_ROOT: root, APPROVE_DIRS: dirs.join(':'), ...(log ? { APPROVE_LOG: log } : {}) } } } };
}

// `mcpConfig`: a file holding approverConfig, for a step whose developer
// approves writes under .claude/skills (see approver.mjs).
export function claudeArgs({ prompt, model, effort, resume = null, addDirs = [], budgetUsd = null, mcpConfig = null }) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--effort', effort,
    '--setting-sources', 'project,local', '--strict-mcp-config', '--permission-mode', 'acceptEdits',
    '--allowedTools', ...ALLOWED_TOOLS, '--disallowedTools', ...DISALLOWED_TOOLS];
  for (const d of addDirs) args.push('--add-dir', d);
  if (budgetUsd) args.push('--max-budget-usd', String(budgetUsd));
  if (mcpConfig) args.push('--mcp-config', mcpConfig, '--permission-prompt-tool', APPROVER_TOOL);
  if (resume) args.push('--resume', resume);
  return args;
}

// Variables that would tie the agent to the session that started the runner,
// or log it in some other way than the profile's subscription login; and
// NODE_TEST_CONTEXT, which makes a `node --test` started under a test run
// report to that run instead of printing its own results.
const DROP = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_JOB_DIR|CLAUDE_PID|CLAUDE_EFFORT|ANTHROPIC_.*|NODE_TEST_CONTEXT)$/;

export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !DROP.test(k)));
}

/** The command for an agent binary: a .mjs file (the oracle) runs under this node. */
export function command(bin, args) {
  return bin.endsWith('.mjs') ? [process.execPath, [bin, ...args]] : [bin, args];
}

/** The PIDs below `pid`, deepest first, found with `pgrep -P`. */
export function descendants(pid) {
  let children = [];
  try {
    children = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch {
    // pgrep exits 1 when there is no child
  }
  return children.flatMap((c) => [...descendants(c), c]);
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Signal the agent and every process below it, deepest first; returns the
 * PIDs signalled. Only this tree: never a process group or a name, which
 * could reach other agents' processes.
 */
export function signalTree(pid, signal) {
  const tree = [...descendants(pid), pid];
  for (const p of tree) {
    try {
      process.kill(p, signal);
    } catch {
      // it has exited already
    }
  }
  return tree;
}

/**
 * Run the agent once; resolves with its output and exit, never rejects on a
 * non-zero exit. On a timeout the agent and every process still below it (a
 * server, a test run) get SIGTERM, then SIGKILL after `graceMs`; anything
 * signalled that outlives the agent is killed when the agent exits.
 * `survivors` lists any still running a second later. A process that
 * detached (left behind by a shell that has exited) is not below the agent
 * and is not reached.
 */
export function invoke({ bin, args, cwd, env = cleanEnv(), timeoutMs = 20 * 60 * 1000, graceMs = 10000, untilInit = false }) {
  const [cmd, argv] = command(bin, args);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killer = null;
    let signalled = [];
    const stop = () => {
      signalled = signalTree(child.pid, 'SIGTERM');
      killer ??= setTimeout(() => { signalled = [...new Set([...signalled, ...signalTree(child.pid, 'SIGKILL')])]; }, graceMs);
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d;
      // For the baseline only the init event is wanted: stop before any work.
      if (untilInit && stdout.split('\n').slice(0, -1).some((l) => l.includes('"subtype":"init"'))) stop();
    });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); clearTimeout(killer); reject(err); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(killer);
      // Whatever was signalled and has not exited is killed now. A killed
      // process can still answer for a moment before it is reaped, so the
      // check waits up to a second before calling anything a survivor.
      for (const p of signalled) if (alive(p)) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
      const done = (survivors) => resolve({ stdout, stderr, code, signal, timedOut, survivors, ms: Date.now() - started });
      const deadline = Date.now() + 1000;
      const check = () => {
        const left = signalled.filter(alive);
        if (left.length === 0 || Date.now() > deadline) done(left);
        else setTimeout(check, 50);
      };
      check();
    });
  });
}
