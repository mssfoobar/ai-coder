#!/usr/bin/env node
// The developer's "yes" to Claude Code's permission prompt, for a share step.
// Claude Code asks before any write under .claude/, whatever the allow rules
// say, and a headless run cannot answer. This MCP server (stdio, built-in
// modules only) is the run's --permission-prompt-tool: it allows a file write
// or edit whose path is inside APPROVE_ROOT (the checkout's .claude/skills)
// and denies everything else, as a developer who asked for a skill would.
//   APPROVE_ROOT=<folder> node evals/lib/approver.mjs
import { appendFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const ROOT = resolve(process.env.APPROVE_ROOT ?? '/nonexistent');
const LOG = process.env.APPROVE_LOG;
const WRITERS = ['Write', 'Edit', 'MultiEdit'];

/** Allowed when a file tool writes inside the root; never a shell command. */
export function decide({ tool_name: tool, input = {} }, root = ROOT) {
  const path = String(input.file_path ?? '');
  const rel = path ? relative(root, resolve(path)) : '..';
  const inside = path && rel && !rel.startsWith('..') && !isAbsolute(rel);
  return WRITERS.includes(tool) && inside
    ? { behavior: 'allow', updatedInput: input }
    : { behavior: 'deny', message: `The developer allows only file writes inside ${root}.` };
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
      if (LOG) appendFileSync(LOG, `${JSON.stringify({ tool: msg.params?.arguments?.tool_name, path: msg.params?.arguments?.input?.file_path ?? null, behavior: answer.behavior })}\n`);
      return send({ id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(answer) }] } });
    }
    send({ id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } });
  });
}
