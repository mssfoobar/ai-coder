// The facts on the pages equal their sources: the criteria table and the README.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, read, requireBuild, site } from './build.mjs';

// Node 22.18 and later strip the types from a .ts file on import.
const { installCommandsFor } = await import(join(site, 'src/data/install.ts'));

before(requireBuild);

const repository = join(site, '..');
const table = JSON.parse(readFileSync(join(repository, 'agents/skills/agent-readiness/references/criteria.json'), 'utf8'));
const readme = readFileSync(join(repository, 'README.md'), 'utf8');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
const assess = read(join(build, 'assess.html'));
const setUp = read(join(build, 'set-up.html'));
const home = read(join(build, 'index.html'));

test('the assess page gives the criteria count from the table', () => {
  assert.match(text(assess), new RegExp(`against ${table.criteria.length} criteria`));
});

test('the home page gives the criteria count and the length of the start-here list from the table', () => {
  assert.match(text(home), new RegExp(`against ${table.criteria.length} criteria`));
  // Twice: under the assessment on the stairs, and beside the picture of the report.
  assert.equal(text(home).split(`up to ${table.startHere.criteria.length} things to do first`).length - 1, 2);
});

test('the assess page gives the number of categories and the length of the start-here list from the table', () => {
  const categories = new Set(table.criteria.map((c) => c.group)).size;
  assert.match(text(assess), new RegExp(`The ${table.criteria.length} criteria fall into ${categories} categories\\.`));
  assert.match(text(assess), new RegExp(`Up to ${table.startHere.criteria.length} things to do first`));
  assert.match(text(assess), new RegExp(`the same ${table.startHere.criteria.length} items in every report`));
});

test('the set-up page gives the README\'s install commands for the two skills it uses', () => {
  // Worked out here from the README and the kit's folders, not from the site's own code: the same
  // lines, one copy line for each of the two skills in place of the assessment's, and a line that removes a skill's tests
  // only for a skill that has a tests folder.
  const names = ['agent-context', 'verify-changes'];
  const block = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim().split('\n');
  const expected = block.flatMap((line) => {
    if (line.startsWith('cp -R ')) return names.map((n) => `cp -R "$kit/agents/skills/${n}" .claude/skills/`);
    if (line.startsWith('rm -rf ')) return names.filter((n) => existsSync(join(repository, 'agents/skills', n, 'tests'))).map((n) => `rm -rf .claude/skills/${n}/tests`);
    return [line];
  });
  assert.equal(expected.filter((line) => /^cp -R .*(agent-context|verify-changes)/.test(line)).length, 2, 'the README\'s block has changed shape');
  const code = /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/.exec(setUp)?.[1];
  assert.ok(code, 'no code block on the set-up page');
  const shown = decode(code.replace(/<br\s*\/?>/g, '\n').replace(/<\/span><span class="token-line"/g, '</span>\n<span class="token-line"').replace(/<[^>]*>/g, '')).trim();
  assert.equal(shown, expected.join('\n'));
  assert.doesNotMatch(shown, /agent-readiness/);
});

test('the install commands for other skills: one copy line each, a tests line only where the skill has tests', () => {
  const commands = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const skills = { 'agent-readiness': { tests: true }, 'with-tests': { tests: true }, 'no-tests': { tests: false } };
  const lines = installCommandsFor(commands, skills, ['with-tests', 'no-tests']).split('\n');
  assert.deepEqual(lines.filter((l) => l.startsWith('cp -R ')), ['cp -R "$kit/agents/skills/with-tests" .claude/skills/', 'cp -R "$kit/agents/skills/no-tests" .claude/skills/']);
  assert.deepEqual(lines.filter((l) => l.startsWith('rm -rf ')), ['rm -rf .claude/skills/with-tests/tests']);
  // Every other line is the README's own, in its order.
  const others = (list) => list.filter((l) => !l.startsWith('cp -R ') && !l.startsWith('rm -rf '));
  assert.deepEqual(others(lines), others(commands.split('\n')));
  // Asked for the assessment itself, it gives the README's commands back unchanged.
  assert.equal(installCommandsFor(commands, skills, ['agent-readiness']), commands);
});

test('the install commands stop the build when the README changes shape, or a skill is not the kit\'s', () => {
  const commands = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const skills = { 'agent-context': { tests: false } };
  assert.throws(() => installCommandsFor(commands.replace('.claude/skills/\n', '.agents/skills/\n'), skills, ['agent-context']), /no longer holds the lines/);
  assert.throws(() => installCommandsFor(commands.replace(/\nrm -rf [^\n]*/, ''), skills, ['agent-context']), /no longer holds the lines/);
  assert.throws(() => installCommandsFor(`${commands}\nls .claude/skills/agent-readiness`, skills, ['agent-context']), /another line that names agent-readiness/);
  assert.throws(() => installCommandsFor(commands, skills, ['no-such-skill']), /"no-such-skill" is not a skill of the kit/);
  // A name every object answers to is not a skill either.
  assert.throws(() => installCommandsFor(commands, skills, ['toString']), /"toString" is not a skill of the kit/);
  assert.throws(() => installCommandsFor(commands, skills, []), /no skill was named/);
});

test('the beta note shows on the assess page while the skill says it is in beta, and only then', () => {
  const skill = readFileSync(join(repository, 'agents/skills/agent-readiness/SKILL.md'), 'utf8');
  const beta = /^metadata:\n(?:[ \t]+.*\n)*?[ \t]+status:\s*beta\s*$/m.test(skill);
  const note = /<aside class="note" aria-label="Beta">([\s\S]*?)<\/aside>/.exec(assess)?.[1];
  assert.equal(note !== undefined, beta);
  if (beta) assert.match(text(note), /^Beta The assessment is in beta\. .*Read a report as a first pass\.$/);
});

test('the skill\'s own beta note is the one the assess page puts into plain words', () => {
  // The page says the note in its own plain words, so the words are typed on the page and not
  // read from the skill. This pins the skill's note. If it fails, the skill's note has changed:
  // reword the note in site/docs/assess.mdx to say what the skill now says, then update the text here.
  const facts = JSON.parse(readFileSync(join(site, 'src/data/kit-facts.json'), 'utf8'));
  assert.equal(
    facts.skills['agent-readiness'].betaNote,
    'Verdicts follow a fixed table and the arithmetic is checked, but how consistently different runs judge the same repository has not been measured on table 1.1. Read a report as a structured first pass.',
  );
});

test('the command that prints the criteria is the one the skill gives, at the path the install puts it', () => {
  const skill = readFileSync(join(repository, 'agents/skills/agent-readiness/SKILL.md'), 'utf8');
  assert.match(skill, /node <installed skill>\/scripts\/readiness\.mjs criteria/);
  // The install block copies the skill to .claude/skills/agent-readiness.
  assert.match(readme, /cp -R "\$kit\/agents\/skills\/agent-readiness" \.claude\/skills\//);
  // The command is broken over two lines with a backslash, so that it fits the column.
  assert.match(text(assess), /node \.claude\/skills\/agent-readiness\/scripts\/readiness\.mjs \\ criteria/);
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
