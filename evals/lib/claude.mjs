// Starting the agent under test: `claude -p` with the subscription login of
// the current profile, none of its personal settings, and a fixed set of tools.
import { spawn } from 'node:child_process';

// Tools a team's developer would let the kit use on a scratch checkout.
export const ALLOWED_TOOLS = [
  'Read', 'Glob', 'Grep', 'Write', 'Edit', 'Task', 'Skill',
  'Bash(node:*)', 'Bash(git:*)', 'Bash(mkdir:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)',
  'Bash(tail:*)', 'Bash(wc:*)', 'Bash(find:*)', 'Bash(printf:*)', 'Bash(npm test:*)',
];

// Tools that reach outside the run, or ask a person who is not there. The
// agent asks in plain text instead, and the runner answers.
export const DISALLOWED_TOOLS = [
  'AskUserQuestion', 'WebFetch', 'WebSearch', 'SendMessage', 'ListAgents', 'RemoteTrigger',
  'PushNotification', 'Workflow', 'CronCreate', 'CronDelete', 'ScheduleWakeup', 'EnterWorktree',
  'PublishPlugin', 'ShareOnboardingGuide', 'DesignSync', 'Monitor',
];

export function claudeArgs({ prompt, model, effort, resume = null, addDirs = [], budgetUsd = null }) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--effort', effort,
    '--setting-sources', 'project,local', '--strict-mcp-config',
    '--allowedTools', ...ALLOWED_TOOLS, '--disallowedTools', ...DISALLOWED_TOOLS];
  for (const d of addDirs) args.push('--add-dir', d);
  if (budgetUsd) args.push('--max-budget-usd', String(budgetUsd));
  if (resume) args.push('--resume', resume);
  return args;
}

// Variables that would tie the agent to the session that started the runner,
// or log it in some other way than the profile's subscription login.
const DROP = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_JOB_DIR|CLAUDE_PID|CLAUDE_EFFORT|ANTHROPIC_.*)$/;

export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !DROP.test(k)));
}

/** The command for an agent binary: a .mjs file (the oracle) runs under this node. */
export function command(bin, args) {
  return bin.endsWith('.mjs') ? [process.execPath, [bin, ...args]] : [bin, args];
}

/** Run the agent once; resolves with its output and exit, never rejects on a non-zero exit. */
export function invoke({ bin, args, cwd, env = cleanEnv(), timeoutMs = 20 * 60 * 1000, untilInit = false }) {
  const [cmd, argv] = command(bin, args);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d;
      // For the baseline only the init event is wanted: stop before any work.
      if (untilInit && stdout.split('\n').slice(0, -1).some((l) => l.includes('"subtype":"init"'))) child.kill('SIGTERM');
    });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, signal, timedOut, ms: Date.now() - started });
    });
  });
}
