// The facts on the pages equal their sources: the criteria table and the README.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, read, requireBuild, site } from './build.mjs';

before(requireBuild);

const repository = join(site, '..');
const table = JSON.parse(readFileSync(join(repository, 'agents/skills/agent-readiness/references/criteria.json'), 'utf8'));
const readme = readFileSync(join(repository, 'README.md'), 'utf8');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
const assess = read(join(build, 'assess.html'));
const setUp = read(join(build, 'set-up.html'));

test('the assess page gives the criteria count from the table', () => {
  assert.match(text(assess), new RegExp(`against ${table.criteria.length} criteria`));
});

test('the category table equals the criteria table: every category, its count, the total and the version', () => {
  const html = /<table class="facts-table">([\s\S]*?)<\/table>/.exec(assess)?.[1];
  assert.ok(html, 'no category table on the assess page');
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => text(c[1])));
  const counts = new Map();
  for (const c of table.criteria) counts.set(c.group, (counts.get(c.group) ?? 0) + 1);
  assert.deepEqual(rows.slice(1, -1), [...counts].map(([name, n]) => [name, String(n)]));
  assert.deepEqual(rows.at(-1), ['All criteria', String(table.criteria.length)]);
  assert.match(text(html), new RegExp(`Criteria table ${table.tableVersion.replace('.', '\\.')}\\.`));
});

test('the start-here list equals the table, in its order', () => {
  const titles = Object.fromEntries(table.criteria.map((c) => [c.id, c.title]));
  const list = /<ol class="start-here">([\s\S]*?)<\/ol>/.exec(assess)?.[1] ?? '';
  const shown = [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
  assert.deepEqual(shown, table.startHere.criteria.map((id) => titles[id]));
});

test('the set-up page splits all start-here items between the two stages, each once', () => {
  const titles = Object.fromEntries(table.criteria.map((c) => [c.id, c.title]));
  const split = /<div class="split">([\s\S]*?)<\/figure>/.exec(setUp)?.[1] ?? '';
  const shown = [...split.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1])).sort();
  assert.deepEqual(shown, table.startHere.criteria.map((id) => titles[id]).sort());
});

test('the install block equals the first sh block under "## Install" in the README', () => {
  const block = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const code = /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/.exec(assess)?.[1];
  assert.ok(code, 'no code block on the assess page');
  const shown = decode(code.replace(/<br\s*\/?>/g, '\n').replace(/<\/span><span class="token-line"/g, '</span>\n<span class="token-line"').replace(/<[^>]*>/g, '')).trim();
  assert.equal(shown, block);
});
