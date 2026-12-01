#!/usr/bin/env node
// The developer's "yes" to Claude Code's permission prompt, for a share step.
// Claude Code asks before any write under .claude/, whatever the allow rules
// say, and a headless run cannot answer. This MCP server (stdio, built-in
// modules only) is the run's --permission-prompt-tool. It says yes, as a
// developer who asked for a skill would, to:
// - a file write or edit inside APPROVE_ROOT (the checkout's .claude/skills);
// - a shell command made only of the programs the run already allows (git,
//   node, npm test, mkdir and the read-only ones), plus `cd` into a folder of
//   APPROVE_DIRS (the checkout and the reports folder), that names nothing
//   under .claude/ outside .claude/skills.
// Everything else gets a no.
//   APPROVE_ROOT=<folder> APPROVE_DIRS=<a>:<b> node evals/lib/approver.mjs
import { appendFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const ROOT = resolve(process.env.APPROVE_ROOT ?? '/nonexistent');
const DIRS = (process.env.APPROVE_DIRS ?? '').split(':').filter(Boolean).map((d) => resolve(d));
// The programs the run's --allowedTools already allow (claude.mjs), and cd.
const PROGRAMS = ['git', 'node', 'mkdir', 'ls', 'cat', 'head', 'tail', 'wc', 'find', 'printf', 'npm', 'cd'];

const inside = (path, root) => {
  const rel = relative(root, resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};
const within = (path, root) => resolve(path) === resolve(root) || inside(path, root);
// macOS reaches the temporary folder as /var and as /private/var.
const variants = (p) => [p, p.replace(/^\/private\/var\//, '/var/'), p.replace(/^\/var\//, '/private/var/')];

/** A shell command a developer would allow: see the header. */
export function shellAllowed(command, { root = ROOT, dirs = DIRS } = {}) {
  // Heredoc bodies are data, not commands.
  const text = String(command).replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, '');
  if (/[`]|\$\(/.test(text)) return false;
  for (const m of text.matchAll(/(?:^|[\s'"=])((?:\/|\.\/)?[^\s'"]*\.claude(?:\/[^\s'";&|]*)?)/g)) {
    const p = m[1];
    if (!/\.claude\/skills(\/|$)/.test(p)) return false;
    if (isAbsolute(p) && !variants(p).some((v) => within(v, root))) return false;
  }
  const segments = text.split(/&&|\|\||[;|\n]/).map((s) => s.trim()).filter(Boolean);
  if (!segments.length) return false;
  return segments.every((seg) => {
    const words = seg.replace(/^(\w+=\S*\s+)+/, '').split(/\s+/);
    if (!PROGRAMS.includes(words[0])) return false;
    if (words[0] === 'npm') return words[1] === 'test';
    if (words[0] === 'cd') return words.length === 2 && (!isAbsolute(words[1].replace(/^['"]|['"]$/g, '')) || dirs.some((d) => variants(words[1].replace(/^['"]|['"]$/g, '')).some((v) => within(v, d))));
    return true;
  });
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
