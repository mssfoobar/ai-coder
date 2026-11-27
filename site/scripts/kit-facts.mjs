// Reads the facts the pages show from the kit's own files and writes src/data/kit-facts.json.
// One fact, one home: a page never retypes what these files say. Built-in modules only.
//
//   node scripts/kit-facts.mjs [--root <repository>] [--out <file>]
//
// It stops with a message naming the file or heading when a source is missing or changed shape.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');

export class FactError extends Error {}

function readSource(root, path) {
  const file = join(root, path);
  if (!existsSync(file)) throw new FactError(`kit-facts: ${path} is missing (looked in ${root})`);
  return readFileSync(file, 'utf8');
}

/** The criteria table: its version, the count, the categories in table order, the start-here items. */
export function criteriaFacts(root) {
  const path = 'agents/skills/agent-readiness/references/criteria.json';
  let table;
  try {
    table = JSON.parse(readSource(root, path));
  } catch (e) {
    if (e instanceof FactError) throw e;
    throw new FactError(`kit-facts: ${path} is not valid JSON: ${e.message}`);
  }
  const { tableVersion, criteria, startHere } = table;
  if (!tableVersion || !Array.isArray(criteria) || !Array.isArray(startHere?.criteria)) {
    throw new FactError(`kit-facts: ${path} has no tableVersion, criteria list or startHere.criteria`);
  }
  const categories = [];
  for (const c of criteria) {
    if (!c.id || !c.title || !c.group) throw new FactError(`kit-facts: a criterion in ${path} lacks an id, title or group`);
    const found = categories.find((g) => g.name === c.group);
    if (found) found.count += 1;
    else categories.push({ name: c.group, count: 1 });
  }
  const byId = new Map(criteria.map((c) => [c.id, c]));
  const start = startHere.criteria.map((id) => {
    const c = byId.get(id);
    if (!c) throw new FactError(`kit-facts: start-here item "${id}" is not a criterion in ${path}`);
    return { id, title: c.title, reason: c.reason ?? '' };
  });
  return { tableVersion, count: criteria.length, categories, startHere: start };
}

/**
 * The plain `key: value` pairs directly under `metadata:` in a front matter block. Only that
 * block is read, so a `version:` or `status:` anywhere else cannot be mistaken for the skill's.
 */
function metadataOf(front) {
  const lines = front.split('\n');
  const start = lines.findIndex((l) => /^metadata:\s*$/.test(l));
  const found = {};
  if (start < 0) return found;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') continue;
    if (!/^\s/.test(line)) break; // the next top-level key ends the block
    const m = /^\s+([A-Za-z_][\w-]*):\s*["']?([^"'#]*?)["']?\s*(?:#.*)?$/.exec(line);
    if (m) found[m[1]] = m[2];
  }
  return found;
}

/** Each skill's version and status, from the front matter of its SKILL.md, and whether its folder holds tests. */
export function skillFacts(root) {
  const dir = join(root, 'agents/skills');
  if (!existsSync(dir)) throw new FactError(`kit-facts: agents/skills is missing (looked in ${root})`);
  const skills = {};
  for (const name of readdirSync(dir).sort()) {
    const path = `agents/skills/${name}/SKILL.md`;
    if (!existsSync(join(root, path))) continue;
    const text = readSource(root, path);
    const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
    if (!front) throw new FactError(`kit-facts: ${path} has no front matter`);
    const metadata = metadataOf(front);
    const version = metadata.version;
    if (!version) throw new FactError(`kit-facts: ${path} has no metadata.version`);
    const status = metadata.status ?? null;
    // The skill's own beta note: the first quoted paragraph that starts "**Beta.**".
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith('> **Beta.**'));
    let beta = null;
    if (at >= 0) {
      const quote = [];
      for (let i = at; i < lines.length && lines[i].startsWith('>'); i++) quote.push(lines[i].replace(/^>\s?/, ''));
      beta = quote.join(' ').replace(/^\*\*Beta\.\*\*/, '');
    }
    skills[name] = {
      version,
      status,
      betaNote: beta ? beta.replace(/\s+/g, ' ').trim() : null,
      // The install commands remove a skill's own tests from the copy; only a skill that has some needs that line.
      tests: existsSync(join(dir, name, 'tests')),
    };
  }
  for (const needed of ['agent-readiness', 'agent-context', 'verify-changes']) {
    if (!skills[needed]) throw new FactError(`kit-facts: agents/skills/${needed}/SKILL.md is missing`);
  }
  // The status and the note must agree: the map shows the status, the assess page the note.
  const readiness = skills['agent-readiness'];
  if (readiness.status === 'beta' && !readiness.betaNote) {
    throw new FactError('kit-facts: agents/skills/agent-readiness/SKILL.md is in beta but has no "> **Beta.**" note');
  }
  if (readiness.betaNote && readiness.status !== 'beta') {
    throw new FactError('kit-facts: agents/skills/agent-readiness/SKILL.md has a "> **Beta.**" note but metadata.status is not beta');
  }
  return skills;
}

/** The install commands: the first sh block under "## Install" in the root README. */
export function installFacts(root) {
  const text = readSource(root, 'README.md');
  const section = /^## Install\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1];
  if (section === undefined) throw new FactError('kit-facts: README.md has no "## Install" heading');
  const block = /^```sh\n([\s\S]*?)^```/m.exec(section)?.[1];
  if (!block) throw new FactError('kit-facts: README.md has no ```sh block under "## Install"');
  return { commands: block.replace(/\n$/, '') };
}

export function kitFacts(root) {
  return {
    criteria: criteriaFacts(root),
    skills: skillFacts(root),
    install: installFacts(root),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const at = process.argv.indexOf(name);
    return at > 0 ? process.argv[at + 1] : fallback;
  };
  const root = arg('--root', join(site, '..'));
  const out = arg('--out', join(site, 'src/data/kit-facts.json'));
  try {
    const facts = kitFacts(root);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`);
    console.log(`kit-facts: wrote ${relative(process.cwd(), out)} (table ${facts.criteria.tableVersion}, ${facts.criteria.count} criteria)`);
  } catch (e) {
    if (!(e instanceof FactError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}
