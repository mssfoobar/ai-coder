#!/usr/bin/env node
// The developer's "yes" to Claude Code's permission prompt, for a share step.
// Claude Code asks before any write under .claude/, whatever the allow rules
// say, and a headless run cannot answer. This MCP server (stdio, built-in
// modules only) is the run's --permission-prompt-tool. It says yes, as a
// developer who asked for a skill would, to:
// - a file write or edit inside APPROVE_ROOT (the checkout's .claude/skills);
// - a shell command made only of the programs the run already allows (git,
//   node, npm test, mkdir and the read-only ones), cd and a few more that only
//   read or print, in which every path resolves inside APPROVE_DIRS (the
//   checkout and the reports folder) and any path under a .claude folder is
//   that folder or inside its skills.
// Everything else gets a no.
//   APPROVE_ROOT=<folder> APPROVE_DIRS=<a>:<b> node evals/lib/approver.mjs
//
// It is a stand-in for the developer at the run's own trust level, not a
// boundary: `node -e` is already allowed and can write anywhere. It keeps the
// agent from changing what it should not by plain shell (settings, hooks, a
// personal skill, files outside the run).
import { appendFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const ROOT = resolve(process.env.APPROVE_ROOT ?? '/nonexistent');
const DIRS = (process.env.APPROVE_DIRS ?? '').split(':').filter(Boolean).map((d) => resolve(d));
// The programs the run's --allowedTools already allow (claude.mjs), and cd.
// The programs the run's --allowedTools already allow (claude.mjs), cd, and
// a few that only read or print.
const PROGRAMS = ['git', 'node', 'mkdir', 'ls', 'cat', 'head', 'tail', 'wc', 'find', 'printf', 'npm', 'cd', 'grep', 'which', 'pwd', 'echo'];

const inside = (path, root) => {
  const rel = relative(root, resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};
const within = (path, root) => resolve(path) === resolve(root) || inside(path, root);
// macOS reaches the temporary folder as /var and as /private/var.
const variants = (p) => [p, p.replace(/^\/private\/var\//, '/var/'), p.replace(/^\/var\//, '/private/var/')];

/**
 * The command with heredoc bodies taken out (the line that starts one stays),
 * or null when it cannot be read safely: a here-string (`<<<`), or a heredoc
 * that never closes. A `<<` inside quotes starts nothing.
 */
export function withoutHeredocs(command) {
  if (String(command).includes('<<<')) return null;
  const out = [];
  let tag = null;
  for (const line of String(command).split('\n')) {
    if (tag) {
      if (line.trim() === tag) tag = null;
      continue;
    }
    out.push(line);
    // Quoted text that is not a heredoc's own tag cannot start one.
    const bare = line.replace(/(<<-?\s*)?(['"])(.*?)\2/g, (m, start) => (start ? m : ' '));
    tag = /<<-?\s*(['"]?)(\w+)\1/.exec(bare)?.[2] ?? null;
  }
  return tag ? null : out.join('\n');
}

// Shell features that reach past a plain list of commands: substitution,
// variables and home (`$`, backticks, a `~` that does not follow a letter or
// digit, so `HEAD~1` stays), escapes, process substitution,
// a command sent to the background (a lone `&`), and find's actions.
const BEYOND = /[`$\\]|(^|[^A-Za-z0-9])~|<\(|>\(|(^|[^&>0-9])&(?![&>])|\s-(exec|execdir|ok|okdir|delete|fprint\w*)\b/;
// Git, only for what writing a skill needs: reading, staging, committing, a
// new branch and a scratch worktree. Nothing that writes the working tree
// from other refs or patches (apply, merge, reset, restore, stash and so on).
const GIT_ALLOWED = ['status', 'log', 'show', 'diff', 'add', 'commit', 'branch', 'switch', 'checkout', 'worktree', 'rev-parse', 'ls-files', 'ls-tree', 'grep', 'rm', 'mv'];

/**
 * A shell command a developer who asked for a skill would allow (see the
 * header). Every path the command names, resolved from the folder each `cd`
 * leaves it in, must be inside the checkout or the reports folder, and any
 * path under a .claude folder must be inside .claude/skills.
 */
export function shellAllowed(command, { root = ROOT, dirs = DIRS, cwd = dirs[0] } = {}) {
  const text = withoutHeredocs(command);
  if (text === null || !cwd || BEYOND.test(text)) return false;
  // A quoted text with spaces in it (a commit message) is one plain word.
  // Other quotes only group: taking them out stops `.cla''ude` hiding a path.
  const plain = text.replace(/"[^"]*\s[^"]*"|'[^']*\s[^']*'/g, 'TEXT').replace(/['"]/g, '');
  const segments = plain.split(/&&|\|\||[;|\n]/).map((x) => x.trim()).filter(Boolean);
  if (!segments.length) return false;
  // Brace expansion would turn one checked word into several unchecked ones.
  if (/\{[^}]*(,|\.\.)[^}]*\}/.test(plain)) return false;
  let here = cwd;
  // A path is fine inside the checkout or the reports folder, never inside a
  // .git folder, and under a .claude folder only inside its skills (the cold
  // test's copy has its own); `ls` and `mkdir` may name the .claude folder
  // itself. /dev/null takes any output.
  let program = null;
  const ok = (target) => {
    const full = resolve(here, target);
    if (full === '/dev/null') return true;
    if (!dirs.some((d) => variants(full).some((v) => within(v, d)))) return false;
    if (/\/\.git(\/|$)/.test(full)) return false;
    if (/\/\.claude$/.test(full)) return ['ls', 'mkdir'].includes(program);
    return !/\/\.claude\//.test(full) || /\/\.claude\/skills(\/|$)/.test(full.slice(full.indexOf('/.claude/')));
  };
  for (const seg of segments) {
    const words = seg.split(/\s+/);
    const args = words.slice(1);
    program = words[0];
    if (program.includes('=') || !PROGRAMS.includes(program)) return false;
    const redirect = (a) => /^(\d*>>?|&>>?)/.test(a);
    if (program === 'npm' && (args[0] !== 'test' || args.slice(1).some((a) => !redirect(a)))) return false;
    if (program === 'git') {
      if (!GIT_ALLOWED.includes(args[0])) return false;
      // A new branch only: switching to or checking out a ref, or `-- <path>`, writes from git data.
      if (['switch', 'checkout'].includes(args[0]) && (!args.some((a) => /^-[bBcC]$/.test(a)) || args.includes('--'))) return false;
    }
    // An option's own output file (git's --output, -o) is a write no path check sees.
    if (args.some((a) => /^--output/.test(a) || /^--prefix/.test(a))) return false;
    // A path given as an option's value: --opt=<path>.
    for (const a of args) {
      const value = /^--?[\w-]+=(.+)$/.exec(a)?.[1];
      if (value && (value.includes('/') || value.startsWith('.')) && !/^\w+:\/\//.test(value) && !ok(value)) return false;
    }
    // Redirect targets (not a descriptor like 2>&1).
    for (const m of seg.matchAll(/(?:\d*>>?|&>>?)\s*([^\s&]\S*)/g)) if (!ok(m[1])) return false;
    if (/(?:^|\s)(?:\d*>>?|&>>?)\s*$/.test(seg)) return false;
    // Every word that looks like a path.
    for (const w of args) {
      const word = w.replace(/^\d*>>?|^&>>?/, '');
      if ((word.includes('/') || word.startsWith('.')) && !/^-/.test(word) && !/^\w+:\/\//.test(word) && !ok(word)) return false;
    }
    if (program === 'cd') {
      const to = args.filter((a) => !/^(\d*>>?|&>>?)/.test(a));
      // Never into a .claude folder itself: a bare file name there would
      // name its settings.
      if (to.length !== 1 || !ok(to[0]) || /\/\.claude$/.test(resolve(here, to[0]))) return false;
      here = resolve(here, to[0]);
    }
  }
  return true;
}
const LOG = process.env.APPROVE_LOG;
const WRITERS = ['Write', 'Edit', 'MultiEdit'];

/** Yes for a file write inside the root, or a shell command shellAllowed accepts. */
export function decide({ tool_name: tool, input = {} }, root = ROOT, dirs = DIRS) {
  const path = String(input.file_path ?? '');
  const yes = (WRITERS.includes(tool) && path && variants(path).some((v) => inside(v, root)))
    || (tool === 'Bash' && shellAllowed(input.command ?? '', { root, dirs }));
  return yes
    ? { behavior: 'allow', updatedInput: input }
    : { behavior: 'deny', message: `The developer says no: they allow file writes inside ${root}, and shell commands of the run's own tools that touch nothing else under .claude.` };
}

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const TOOL = { name: 'approve', description: 'Answers a permission prompt.', inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] } };

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id === undefined) return;
    if (msg.method === 'initialize') return send({ id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'eval-approver', version: '0.1.0' } } });
    if (msg.method === 'tools/list') return send({ id: msg.id, result: { tools: [TOOL] } });
    if (msg.method === 'tools/call') {
      const answer = decide(msg.params?.arguments ?? {});
      const input = msg.params?.arguments?.input ?? {};
      if (LOG) appendFileSync(LOG, `${JSON.stringify({ tool: msg.params?.arguments?.tool_name, path: input.file_path ?? null, command: input.command ? String(input.command).slice(0, 300) : null, behavior: answer.behavior })}\n`);
      return send({ id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(answer) }] } });
    }
    send({ id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } });
  });
}
