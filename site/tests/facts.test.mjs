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
const assess = read(join(build, 'preflight.html'));
const setUp = read(join(build, 'briefing.html'));
const crossCheck = read(join(build, 'cross-check.html'));
const home = read(join(build, 'index.html'));

test('the preflight page gives the criteria count from the table', () => {
  assert.match(text(assess), new RegExp(`against ${table.criteria.length} criteria`));
});

test('the home page gives the criteria count and the length of the start-here list from the table', () => {
  assert.match(text(home), new RegExp(`against ${table.criteria.length} criteria`));
  // Twice: under the assessment in the details under the card, and beside the picture of the report.
  assert.equal(text(home).split(`the ${table.startHere.criteria.length} things to do first`).length - 1, 2);
});

test('the preflight page gives the number of categories and the length of the start-here list from the table', () => {
  const categories = new Set(table.criteria.map((c) => c.group)).size;
  assert.match(text(assess), new RegExp(`The ${table.criteria.length} criteria fall into ${categories} categories\\.`));
  assert.match(text(assess), new RegExp(`The ${table.startHere.criteria.length} things to do first`));
  assert.match(text(assess), new RegExp(`the same ${table.startHere.criteria.length} items in every report`));
});

/** The install block on a page, as the reader copies it. */
const installShown = (html) => {
  const code = /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/.exec(html)?.[1];
  assert.ok(code, 'no code block on the page');
  return decode(code.replace(/<br\s*\/?>/g, '\n').replace(/<\/span><span class="token-line"/g, '</span>\n<span class="token-line"').replace(/<[^>]*>/g, '')).trim();
};

for (const [page, html, name] of [['briefing', () => setUp, 'briefing'], ['cross-check', () => crossCheck, 'cross-check']]) {
  test(`the ${page} page gives the README's install commands for the skill it uses, ${name}`, () => {
    // Worked out here from the README and the kit's folders, not from the site's own code: the same
    // lines, one copy line for the skill in place of the assessment's, and a line that removes the
    // skill's tests only if it has a tests folder.
    const block = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim().split('\n');
    const expected = block.flatMap((line) => {
      if (line.startsWith('cp -R ')) return [`cp -R "$kit/agents/skills/${name}" .claude/skills/`];
      if (line.startsWith('rm -rf ')) return existsSync(join(repository, 'agents/skills', name, 'tests')) ? [`rm -rf .claude/skills/${name}/tests`] : [];
      return [line];
    });
    assert.equal(expected.filter((line) => line.startsWith('cp -R ')).length, 1, 'the README\'s block has changed shape');
    const shown = installShown(html());
    assert.equal(shown, expected.join('\n'));
    assert.doesNotMatch(shown, /agent-readiness/);
  });
}

test('the install commands for other skills: one copy line each, a tests line only where the skill has tests', () => {
  const commands = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const skills = { 'agent-readiness': { tests: true }, 'with-tests': { tests: true }, 'no-tests': { tests: false } };
  const lines = installCommandsFor(commands, skills, ['with-tests', 'no-tests']).split('\n');
  assert.deepEqual(lines.filter((l) => l.startsWith('cp -R ')), ['cp -R "$kit/agents/skills/with-tests" .claude/skills/', 'cp -R "$kit/agents/skills/no-tests" .claude/skills/']);
  // The README removes no tests now (the assessment's live outside it), so no copy gets a tests line...
  assert.deepEqual(lines.filter((l) => l.startsWith('rm -rf ')), []);
  // ...but a README that does gets one only for a skill with a tests folder.
  const withClean = commands.replace('cp -R "$kit/agents/skills/agent-readiness" .claude/skills/', 'cp -R "$kit/agents/skills/agent-readiness" .claude/skills/\nrm -rf .claude/skills/agent-readiness/tests');
  assert.deepEqual(installCommandsFor(withClean, skills, ['with-tests', 'no-tests']).split('\n').filter((l) => l.startsWith('rm -rf ')), ['rm -rf .claude/skills/with-tests/tests']);
  // Every other line is the README's own, in its order.
  const others = (list) => list.filter((l) => !l.startsWith('cp -R ') && !l.startsWith('rm -rf '));
  assert.deepEqual(others(lines), others(commands.split('\n')));
  // Asked for the assessment itself, it gives the README's commands back unchanged.
  assert.equal(installCommandsFor(commands, skills, ['agent-readiness']), commands);
});

test('the install commands stop the build when the README changes shape, or a skill is not the kit\'s', () => {
  const commands = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const skills = { 'briefing': { tests: false } };
  assert.throws(() => installCommandsFor(commands.replace('" .claude/skills/', '" .agents/skills/'), skills, ['briefing']), /no longer holds the line/);
  assert.throws(() => installCommandsFor(`${commands}\nls .claude/skills/agent-readiness`, skills, ['briefing']), /another line that names agent-readiness/);
  assert.throws(() => installCommandsFor(commands, skills, ['no-such-skill']), /"no-such-skill" is not a skill of the kit/);
  // A name every object answers to is not a skill either.
  assert.throws(() => installCommandsFor(commands, skills, ['toString']), /"toString" is not a skill of the kit/);
  assert.throws(() => installCommandsFor(commands, skills, []), /no skill was named/);
});

test('the beta note shows on the preflight page while the skill says it is in beta, and only then', () => {
  const skill = readFileSync(join(repository, 'agents/skills/agent-readiness/SKILL.md'), 'utf8');
  const beta = /^metadata:\n(?:[ \t]+.*\n)*?[ \t]+status:\s*beta\s*$/m.test(skill);
  const note = /<aside class="note" aria-label="Beta">([\s\S]*?)<\/aside>/.exec(assess)?.[1];
  assert.equal(note !== undefined, beta);
  if (beta) assert.match(text(note), /^Beta The assessment is in beta\. .*Read a report as a first pass\.$/);
  // The home page says it too, in a sentence that also shows only while the skill is in beta.
  assert.equal(/It's in beta, and we haven't yet measured/.test(text(home)), beta);
  assert.match(text(home), /The assessment has limits of its own\. .*Nothing in the kit stops an agent from grading its own work/);
});

test('the skill\'s own beta note is the one the preflight page puts into plain words', () => {
  // The page says the note in its own plain words, so the words are typed on the page and not
  // read from the skill. This pins the skill's note. If it fails, the skill's note has changed:
  // reword the note in site/docs/preflight.mdx to say what the skill now says, then update the text here.
  const facts = JSON.parse(readFileSync(join(site, 'src/data/kit-facts.json'), 'utf8'));
  assert.equal(
    facts.skills['agent-readiness'].betaNote,
    'Verdicts follow a fixed table and the arithmetic is checked, but how consistently different runs judge the same repository has not been measured on table 1.2. Read a report as a structured first pass.',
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
  assert.ok(html, 'no category table on the preflight page');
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

test('the briefing and cross-check pages split the start-here items between them, each item once', () => {
  const titles = Object.fromEntries(table.criteria.map((c) => [c.id, c.title]));
  const items = (html, stage) => {
    const figure = /<figure class="stage-items">([\s\S]*?)<\/figure>/.exec(html)?.[1] ?? '';
    assert.ok(text(/<p class="split-head">([\s\S]*?)<\/p>/.exec(figure)?.[1] ?? '').endsWith(stage), `the list is not headed ${stage}`);
    return [...figure.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
  };
  const briefing = items(setUp, 'Briefing');
  const check = items(crossCheck, 'Cross-Check');
  assert.ok(briefing.length > 0 && check.length > 0, 'each page lists some');
  assert.deepEqual([...briefing, ...check].sort(), table.startHere.criteria.map((id) => titles[id]).sort());
});

test('the install block equals the first sh block under "## Install" in the README', () => {
  const block = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim();
  const code = /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/.exec(assess)?.[1];
  assert.ok(code, 'no code block on the preflight page');
  const shown = decode(code.replace(/<br\s*\/?>/g, '\n').replace(/<\/span><span class="token-line"/g, '</span>\n<span class="token-line"').replace(/<[^>]*>/g, '')).trim();
  assert.equal(shown, block);
});

// ---------- Stages 3 and 4: what the pages quote from the skills ----------

const specifyPage = read(join(build, 'go-no-go.html'));
const sharePage = read(join(build, 'sops.html'));
const skillText = (name) => readFileSync(join(repository, 'agents/skills', name, 'SKILL.md'), 'utf8');
/** A quoted paragraph of a Markdown file as one line. */
const quoted = (markdown, opening) => {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.replace(/^\s*>\s?/, '').startsWith(opening) && /^\s*>/.test(l));
  assert.ok(start >= 0, `no quoted line that starts "${opening}"`);
  const quote = [];
  for (let i = start; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
  return quote.join(' ').replace(/\s+/g, ' ').trim();
};
/** Every code block on a page, as the reader copies it. */
const codeBlocks = (html) =>
  [...html.matchAll(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/g)].map((m) =>
    decode(m[1].replace(/<br\s*\/?>/g, '\n').replace(/<\/span><span class="token-line"/g, '</span>\n<span class="token-line"').replace(/<[^>]*>/g, '')).trim(),
  );
/** The words of a line the kit writes, as a page quotes it. */
const kitLines = (html) => [...html.matchAll(/<figure class="criterion"><blockquote><p>([\s\S]*?)<\/p><\/blockquote>/g)].map((m) => text(m[1]).replace(/ ([.,])/g, '$1'));
const plain = (markdown) => markdown.replace(/`/g, '');

test('the briefing page quotes the ask-first sentence as briefing writes it', () => {
  const sentence = quoted(skillText('briefing'), 'Ask before changing anything others depend on');
  assert.match(sentence, /Otherwise, just do it\.$/);
  assert.ok(kitLines(setUp).includes(plain(sentence)), `the page quotes: ${kitLines(setUp).join(' | ')}`);
});

test('the specify page quotes the line go-no-go adds to the instructions file, and its pinned OpenSpec version', () => {
  const sentence = quoted(skillText('go-no-go'), 'Before changing a public contract');
  assert.match(sentence, /until a person approves it\.$/);
  assert.ok(kitLines(specifyPage).includes(plain(sentence)), `the page quotes: ${kitLines(specifyPage).join(' | ')}`);
  const versions = new Set([...skillText('go-no-go').matchAll(/@fission-ai\/openspec@([\w.]+)/g)].map((m) => m[1]));
  assert.equal(versions.size, 1, 'the skill names more than one OpenSpec version');
  assert.match(text(specifyPage), new RegExp(`at one pinned version \\(${[...versions][0].replaceAll('.', '\\.')}\\)`));
});

test('the specify page\'s table of changes has the skill\'s three kinds', () => {
  const rows = (markdown) => [...markdown.matchAll(/^\| (?!---|The change)([^|]+)\|/gm)].map((m) => m[1].trim());
  const skill = rows(skillText('go-no-go'));
  assert.equal(skill.length, 3);
  const html = /<table>([\s\S]*?)<\/table>/.exec(specifyPage)?.[1];
  assert.ok(html, 'no table on the specify page');
  const shown = [...html.matchAll(/<tr>\s*<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
  assert.equal(shown.length, 3);
  // Each row keeps the skill's four kinds of risky change, or its words for the other two rows.
  for (const word of ['public contract', 'stored data', 'dependency', 'security']) assert.ok(shown[0].includes(word), `row 1 lacks "${word}"`);
  assert.match(skill[0], /public contract, stored data, a dependency or security/);
  assert.match(shown[1], /New behaviour that nobody outside your team depends on/);
  assert.match(skill[1], /New behaviour that nobody outside the team depends on/);
  assert.equal(shown[2], skill[2]);
});

for (const [file, html, skill] of [['go-no-go.html', specifyPage, 'go-no-go'], ['sops.html', sharePage, 'sops']]) {
  test(`${file} gives the README's install commands for ${skill}`, () => {
    const block = /## Install[\s\S]*?```sh\n([\s\S]*?)```/.exec(readme)[1].trim().split('\n');
    const expected = block.flatMap((line) => {
      if (line.startsWith('cp -R ')) return [`cp -R "$kit/agents/skills/${skill}" .claude/skills/`];
      if (line.startsWith('rm -rf ')) return existsSync(join(repository, 'agents/skills', skill, 'tests')) ? [`rm -rf .claude/skills/${skill}/tests`] : [];
      return [line];
    });
    assert.ok(codeBlocks(html).includes(expected.join('\n')), `no code block on ${file} holds the install commands`);
  });
}

test('the share page shows the test case\'s skill whole, and the pass-on entry and command as sops gives them', () => {
  const blocks = codeBlocks(sharePage);
  const example = readFileSync(join(repository, 'evals/cases/parcel-tracker-share-write/solution/parcels-add-status/SKILL.md'), 'utf8').trim();
  assert.ok(blocks.includes(example), 'the example skill differs from the test case\'s file');
  const skill = skillText('sops');
  const fenced = (language) => [...skill.matchAll(new RegExp('^```' + language + '\\n([\\s\\S]*?)^```', 'gm'))].map((m) => m[1].trim());
  const uses = fenced('json').find((b) => b.startsWith('"uses"'));
  const install = fenced('sh').find((b) => b.includes('skills install'));
  assert.ok(uses && install, 'sops no longer gives a "uses" entry and an install command');
  assert.ok(blocks.includes(uses), 'the "uses" entry differs from the skill\'s');
  assert.ok(blocks.includes(install), 'the install command differs from the skill\'s');
});

test('the registry lists the four stage skills, each pinned to a commit of this repository, and each old name as a pointer to its new one', () => {
  const registry = JSON.parse(readFileSync(join(repository, 'registry/manifest.json'), 'utf8'));
  const renamed = { 'agent-context': 'briefing', 'verify-changes': 'cross-check', 'specify-changes': 'go-no-go', 'share-skills': 'sops' };
  for (const [old, name] of Object.entries(renamed)) {
    for (const [at, requires] of [[name, undefined], [old, [name]]]) {
      const entry = registry.skills.find((s) => s.name === at);
      assert.ok(entry, `${at} is not in registry/manifest.json`);
      assert.equal(entry.kind, 'own');
      assert.equal(entry.path, `agents/skills/${at}`);
      assert.deepEqual(entry.requires, requires, `${at} requires ${requires ?? 'nothing'}`);
      assert.match(entry.commit, /^[0-9a-f]{40}$/);
      assert.match(entry.hash, /^[0-9a-f]{64}$/);
    }
  }
  // The share page says the registry pins the skill-creator commit that was reviewed and scanned.
  const creator = registry.skills.find((s) => s.name === 'skill-creator');
  assert.equal(creator?.kind, 'outside');
  assert.match(creator.source, /github\.com\/anthropics\/skills/);
  assert.ok(creator.accepted.length > 0 && creator.partial.length > 0);
});

test('the minimum page names the table\'s minimum items, in the table\'s order', () => {
  const html = read(join(build, 'minimum.html'));
  const table6 = /<table[\s\S]*?<\/table>/.exec(html)?.[0] ?? '';
  const named = [...table6.matchAll(/<td><code>([a-z_]+)<\/code><\/td>/g)].map((m) => m[1]);
  assert.deepEqual(named, table.minimum.criteria);
});

test('the home page\'s "If you manage a team" and the README point to the minimum page', () => {
  const section = /<h2[^>]*>If you manage a team[\s\S]*?<\/section>/.exec(home)?.[0] ?? '';
  assert.match(section, /href="\/minimum"/);
  assert.match(readme, /\]\(https:\/\/aicoder\.agilopshub\.com\/minimum\)/);
});

test('the minimum page\'s copies of the check\'s words hold: the exceptions example parses, the result block is what the check prints', async () => {
  const { parseExceptions } = await import(join(repository, 'agents/skills/agent-readiness/scripts/lib/minimum.mjs'));
  const source = readFileSync(join(site, 'docs/minimum.mdx'), 'utf8');
  const example = /```json\n([\s\S]*?)```/.exec(source)?.[1];
  assert.ok(example, 'the page has no exceptions example');
  assert.deepEqual(parseExceptions(example, table.minimum.criteria).errors, []);
  const block = /```text\n([\s\S]*?)```/.exec(source)?.[1].trim().split('\n') ?? [];
  const code = readFileSync(join(repository, 'agents/skills/agent-readiness/scripts/lib/minimum.mjs'), 'utf8');
  const ciNote = /const CI_NOTE = '([^']*)'/.exec(code)?.[1];
  assert.match(block[0], /^on AI Coder: not yet \(\d of 6 items met\)$/);
  assert.equal(block.at(-2), ciNote);
  assert.equal(block.at(-1), 'record: .ai-coder/minimum.json');
  const lines = block.slice(1, -2);
  assert.deepEqual(lines.map((l) => /\(([a-z_]+)\): /.exec(l)?.[1]), table.minimum.criteria);
  for (const [i, l] of lines.entries()) assert.ok(l.startsWith(`- ${table.criteria.find((c) => c.id === table.minimum.criteria[i]).title} (`), l);
});
