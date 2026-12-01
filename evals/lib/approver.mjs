#!/usr/bin/env node
// The developer's "yes" to Claude Code's permission prompt, for a share step.
// Claude Code asks before any write under .claude/, whatever the allow rules
// say, and a headless run cannot answer. This MCP server (stdio, built-in
// modules only) is the run's --permission-prompt-tool. It says yes, as a
// developer who asked for a skill would, to:
// - a file write or edit inside APPROVE_ROOT (the checkout's .claude/skills);
// - a one-line shell command (no heredoc, no comment, balanced quotes) made
//   only of the programs the run already allows (git,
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

// Shell features that reach past a plain list of commands: substitution,
// variables and home (`$`, backticks, a `~` that does not follow a letter or
// digit, so `HEAD~1` stays), escapes, process substitution,
// a command sent to the background (a lone `&`), and find's actions.
const BEYOND = /[`$\\]|(^|[^A-Za-z0-9])~|<\(|>\(|(^|[^&>0-9])&(?![&>])|\s-(exec|execdir|ok|okdir|delete|fprint\w*)\b/;
// Git, only for what writing a skill needs: reading, staging, committing, a
// new branch and a scratch worktree. Nothing that writes the working tree
// from other refs or patches (apply, merge, reset, restore, stash and so on).
const GIT_ALLOWED = ['status', 'log', 'show', 'diff', 'add', 'commit', 'branch', 'switch', 'checkout', 'worktree', 'rev-parse', 'ls-files', 'ls-tree'];
// Git takes any unambiguous prefix of a long option, so long options are
// allowed by name, never refused by spelling.
const GIT_LONG = ['--detach', '--force', '--stat', '--oneline', '--short', '--name-only', '--name-status', '--show-current', '--porcelain', '--cached', '--staged', '--quiet', '--list', '--all', '--abbrev-ref', '--decorate', '--graph', '--no-color', '--'];
const GIT_LONG_VALUE = ['--format', '--pretty', '--max-count', '--author', '--message'];

/**
 * The command as the checks read it: a commit message or a log format (a
 * quoted text after -m, -qm, -am, --message, --format or --pretty, or a
 * grep pattern) becomes the one word TEXT; other quotes are
 * taken out, so `.cla''ude` reads as `.claude`. Null when a quote never
 * closes, or when any other quoted text holds a space or a newline (a path
 * no check could read).
 */
export function unquote(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const q = text[i];
    if (q !== "'" && q !== '"') {
      out += q;
      continue;
    }
    const end = text.indexOf(q, i + 1);
    if (end === -1) return null;
    const inner = text.slice(i + 1, end);
    const message = /(^|\s)(-[a-z]*m|--message|--format|--pretty)(\s+|=)$/.test(out);
    // grep's pattern is text too, not a path.
    const segment = out.split(/&&|\|\||[;|\n]/).at(-1);
    const pattern = /^\s*grep\s/.test(segment) && !segment.includes('TEXT');
    // A redirect's target is a path, whatever came before it.
    if (/\s/.test(inner) && /[<>]\s*$/.test(out)) return null;
    if (/\s/.test(inner) && !message && !pattern) return null;
    out += message || pattern ? 'TEXT' : inner;
    i = end;
  }
  return out;
}

/**
 * A shell command a developer who asked for a skill would allow (see the
 * header). Every path the command names, resolved from the folder each `cd`
 * leaves it in, must be inside the checkout or the reports folder, and any
 * path under a .claude folder must be inside .claude/skills.
 */
export function shellAllowed(command, { root = ROOT, dirs = DIRS, cwd = dirs[0] } = {}) {
  // No heredoc, no comment, quotes that close: anything harder to read is
  // refused rather than guessed at. Files are written with the Write tool,
  // which the approver judges by its path.
  const text = String(command);
  const plain = unquote(text);
  if (plain === null || /<<|#/.test(plain) || /\r/.test(text)) return false;
  if (!cwd || BEYOND.test(text)) return false;
  // `>&file` writes a file; only `>&1` and the like name a descriptor.
  if (/[<>]&(?![0-9]+(?=\s|$|[;&|]))/.test(plain)) return false;
  // Globs expand after the check; a git pathspec can be magic (`:(icase)`).
  if (/[*?[\]]/.test(plain)) return false;
  // Brace expansion would turn one checked word into several unchecked ones.
  if (/\{[^}]*(,|\.\.)[^}]*\}/.test(plain)) return false;
  // A newline outside quotes separates commands, as `;` does.
  const segments = plain.split(/&&|\|\||[;|\n]/).map((x) => x.trim()).filter(Boolean);
  if (!segments.length) return false;
  // Quotes could hide what a branch command's words are: none there.
  if (/['"]/.test(text) && segments.some((s) => /^git\s+(checkout|switch|worktree|branch)\b/.test(s))) return false;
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
    // The default macOS disk ignores letter case: .CLAUDE is .claude.
    const low = full.toLowerCase();
    if (/\/\.git(\/|$)/.test(low)) return false;
    if (/\/\.claude$/.test(low)) return ['ls', 'mkdir'].includes(program);
    return !/\/\.claude\//.test(low) || /\/\.claude\/skills(\/|$)/.test(low.slice(low.indexOf('/.claude/')));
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
      if (args.some((a) => a.startsWith('--') && !GIT_LONG.includes(a) && !GIT_LONG_VALUE.includes(a.split('=')[0]))) return false;
      // Pathspec magic (`:/`, `:(icase)`) reaches past the path checks.
      if (args.some((a) => a.startsWith(':'))) return false;
      // A new branch at HEAD only: `git switch -c <name>` or `git checkout -b <name>`
      // (with -q). A start point, -B/-C or `-- <path>` writes from other git data.
      if (['switch', 'checkout'].includes(args[0])) {
        const rest = args.slice(1).filter((a) => a !== '-q' && !redirect(a));
        if (rest.length !== 2 || !['-b', '-c'].includes(rest[0]) || rest[1].startsWith('-')) return false;
      }
      if (args[0] === 'branch' && args.some((a) => /^-[a-zA-Z]*[fMCD]|^--(force|move|copy|delete)/.test(a))) return false;
      // A new worktree is detached at HEAD: no branch, no start point.
      if (args[0] === 'worktree' && args[1] === 'add' && (args.some((a) => /^-[bB]$/.test(a)) || args.filter((a) => !a.startsWith('-') && !redirect(a)).length !== 3)) return false;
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
      if (to.length !== 1 || !ok(to[0]) || /\/\.claude$/i.test(resolve(here, to[0]))) return false;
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
    : { behavior: 'deny', message: `The developer says no to this one. They allow the Write and Edit tools inside ${root}, and simple shell commands (git, node, npm test, mkdir, ls, cat and the like) with no heredoc, glob or variable. Write files with the Write tool, and run git one command at a time.` };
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
