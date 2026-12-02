#!/usr/bin/env node
// Count the words on standard input: `<count> <word>`, most frequent first, ties alphabetical.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function tally(text) {
  const counts = new Map();
  for (const w of text.toLowerCase().match(/[a-z']+/g) ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([w, n]) => `${n} ${w}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = tally(readFileSync(0, 'utf8'));
  if (out.length) process.stdout.write(`${out.join('\n')}\n`);
}
