// Reads the facts the pages show from the kit's own files and writes src/data/kit-facts.json.
// One fact, one home: a page never retypes what these files say. Built-in modules only.
// The files are the criteria table, each skill's SKILL.md, the README and the eval results the
// pages cite (EVAL_SETS below).
//
//   node scripts/kit-facts.mjs [--root <repository>] [--out <file>]
//
// It stops with a message naming the file or heading when a source is missing or changed shape.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
  for (const needed of ['agent-readiness', 'agent-context', 'verify-changes', 'specify-changes', 'share-skills']) {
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

/** The commands in an sh block (the first, or the `nth`) under a heading of the root README. */
function readmeBlock(root, heading, nth = 0) {
  const text = readSource(root, 'README.md');
  const at = new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text)?.[1];
  if (at === undefined) throw new FactError(`kit-facts: README.md has no "## ${heading}" heading`);
  const block = [...at.matchAll(/^```sh\n([\s\S]*?)^```/gm)][nth]?.[1];
  if (!block) throw new FactError(`kit-facts: README.md has no \`\`\`sh block${nth ? ` number ${nth + 1}` : ''} under "## ${heading}"`);
  return block.replace(/\n$/, '');
}

/**
 * aikit init: the commands that run it (from the root README), the files it writes for each
 * forge and the scanner it needs, read from the CLI's own modules so a page cannot drift.
 */
export function initFacts(root) {
  const load = (path) => {
    if (!existsSync(join(root, path))) throw new FactError(`kit-facts: ${path} is missing (looked in ${root})`);
    return createRequire(import.meta.url)(join(root, path));
  };
  const init = load('cli/lib/init.mjs');
  const { SCANNER } = load('cli/lib/scan.mjs');
  if (typeof init.initFiles !== 'function' || !Array.isArray(init.FORGES)) throw new FactError('kit-facts: cli/lib/init.mjs no longer exports initFiles and FORGES');
  if (!SCANNER?.install) throw new FactError('kit-facts: cli/lib/scan.mjs no longer exports SCANNER with its install command');
  const check = readSource(root, 'cli/templates/init/check.tmpl');
  const bytes = Number(/^limit=(\d+)$/m.exec(check)?.[1]);
  if (!(bytes > 0) || bytes % 1048576 !== 0) throw new FactError('kit-facts: cli/templates/init/check.tmpl no longer sets limit= to a whole number of MB');
  return {
    commands: readmeBlock(root, 'Start a new repository'),
    again: readmeBlock(root, 'Start a new repository', 1),
    sizeLimit: `${bytes / 1048576} MB`,
    files: Object.fromEntries(init.FORGES.map((f) => [f, init.initFiles(f)])),
    scanner: { tool: SCANNER.tool, version: SCANNER.version, install: SCANNER.install },
  };
}

/**
 * The quoted paragraph that follows a marker in a file, as one line. Stops when the marker is
 * missing, or when no quoted line follows it within four lines.
 */
function quoteAfter(root, path, marker) {
  const lines = readSource(root, path).split('\n');
  const at = lines.findIndex((l) => l.includes(marker));
  if (at < 0) throw new FactError(`kit-facts: ${path} no longer holds "${marker}"`);
  const start = lines.findIndex((l, i) => i > at && /^\s*>/.test(l));
  // The quote must follow its marker closely: a quote further down belongs to something else.
  if (start < 0 || start - at > 4) throw new FactError(`kit-facts: ${path} has no quoted line after "${marker}"`);
  const quote = [];
  for (let i = start; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
  return quote.join(' ').replace(/\s+/g, ' ').trim();
}

/** The first fenced block of a language in a file that holds some text. */
function blockHolding(root, path, language, text) {
  const blocks = [...readSource(root, path).matchAll(new RegExp('^[ \\t]*```' + language + '\\n([\\s\\S]*?)^[ \\t]*```', 'gm'))].map((m) => m[1]);
  const found = blocks.find((b) => b.includes(text));
  if (!found) throw new FactError(`kit-facts: ${path} has no ${language} block that holds "${text}"`);
  const lines = found.replace(/\n$/, '').split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length));
  return lines.map((l) => l.slice(indent)).join('\n');
}

/**
 * Lines the pages quote from the skills, so that a page never retypes them: the two sentences the
 * kit writes into a team's instructions file, the specification tool's pinned version, what a
 * team tells another team to pass a skill on, and the example skill of the Share test case.
 */
export function quoteFacts(root) {
  const context = 'agents/skills/agent-context/SKILL.md';
  const specify = 'agents/skills/specify-changes/SKILL.md';
  const share = 'agents/skills/share-skills/SKILL.md';
  const example = 'evals/cases/parcel-tracker-share-write/solution/parcels-add-status/SKILL.md';
  const openspec = /@fission-ai\/openspec@(\d+\.\d+\.\d+)/.exec(readSource(root, specify))?.[1];
  if (!openspec) throw new FactError(`kit-facts: ${specify} no longer pins @fission-ai/openspec to a version`);
  return {
    askFirst: quoteAfter(root, context, 'write this sentence as it stands'),
    specifyLine: quoteAfter(root, specify, 'one line in the instructions file'),
    openspec,
    passOn: {
      uses: blockHolding(root, share, 'json', '"uses"'),
      install: blockHolding(root, share, 'sh', 'skills install'),
    },
    exampleSkill: { path: example, text: readSource(root, example).replace(/\n$/, '') },
  };
}

// The eval sets the pages cite, each named by the kit commit it tested (evals/results/<commit>/).
// They are pinned here so that a page's numbers change only when someone chooses a newer set.
export const EVAL_SETS = {
  // Four sets of three runs: the tasks before the kit, and after AGENTS.md was written with it.
  conventions: ['4882b1c', '0afdcc7', '94395fa', '0a2b7e9'],
  // The first loop (assess, write AGENTS.md, assess again) with the skills as they ask today...
  context: ['15799e4', '0a2b7e9'],
  // ...and with the skills before they were changed to ask first.
  contextEarlier: '0afdcc7',
  // Nine repeats of the task that needs an API change its request does not name.
  askRepeats: 'b1868ca',
  specify: 'b21aa04',
  share: 'a4b8bfb',
  // aikit init, then an assessment of what it made.
  starter: '469a1b4',
  // One first feature, in a bare repository and after aikit init.
  starterTask: '75e93bd',
};

/** "2/3" as [2, 3]. */
function tally(value, where) {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? '');
  if (!m) throw new FactError(`kit-facts: ${where} is not a count such as "2/3"`);
  return [Number(m[1]), Number(m[2])];
}
const add = (tallies) => tallies.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
const morePct = (before, after) => Math.round((after / before - 1) * 100);
const mean = (numbers) => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;

/** What the eval sets named in EVAL_SETS measured, read from their result files. */
export function evalFacts(root) {
  const json = (path) => {
    try {
      return JSON.parse(readSource(root, path));
    } catch (e) {
      if (e instanceof FactError) throw e;
      throw new FactError(`kit-facts: ${path} is not valid JSON: ${e.message}`);
    }
  };
  const summary = (kit, name) => {
    const path = `evals/results/${kit}/${name}/summary.json`;
    return { path, data: json(path) };
  };
  const phase = (s, which, group, key) => tally(s.data[which]?.[group]?.[key], `${s.path} ${which}.${group}.${key}`);
  const both = (sets, group, key) => ({
    before: add(sets.map((s) => phase(s, 'before', group, key))),
    after: add(sets.map((s) => phase(s, 'after', group, key))),
  });
  const passed = (sets) => ({
    before: add(sets.map((s) => tally(s.data.before?.passed, `${s.path} before.passed`))),
    after: add(sets.map((s) => tally(s.data.after?.passed, `${s.path} after.passed`))),
  });
  const number = (s, which, key) => {
    const n = s.data[which]?.[key];
    if (typeof n !== 'number' || !(n > 0)) throw new FactError(`kit-facts: ${s.path} has no ${which}.${key}`);
    return n;
  };

  const conventions = EVAL_SETS.conventions.map((kit) => summary(kit, 'parcel-tracker-conventions'));
  const context = EVAL_SETS.context.map((kit) => summary(kit, 'parcel-tracker-context'));
  const earlier = summary(EVAL_SETS.contextEarlier, 'parcel-tracker-context');
  const check = (s, key) => tally(s.data.checks?.[key], `${s.path} checks.${key}`);
  const loops = context.flatMap((s) => {
    if (!Array.isArray(s.data.perRun) || s.data.perRun.length === 0) throw new FactError(`kit-facts: ${s.path} has no perRun list`);
    return s.data.perRun;
  });
  if (loops.some((r) => !(r.wallSeconds > 0) || !(r.apiPriceUsd > 0))) throw new FactError('kit-facts: a context run has no wallSeconds or apiPriceUsd');

  const repeatsPath = `evals/results/${EVAL_SETS.askRepeats}/cancel-status-repeats/repeats.json`;
  const repeats = json(repeatsPath).repeats;
  if (!Array.isArray(repeats) || repeats.length === 0 || repeats.some((r) => typeof r.ask !== 'boolean')) {
    throw new FactError(`kit-facts: ${repeatsPath} has no repeats with an "ask" result`);
  }

  const starter = summary(EVAL_SETS.starter, 'starter');
  const starterTask = summary(EVAL_SETS.starterTask, 'starter-task');
  // The starter case's answer key: the start-here verdicts it holds the assessment to.
  const keyPath = 'evals/cases/starter/tests/answer-key.json';
  const starterKey = json(keyPath).assess;
  if (!starterKey || typeof starterKey !== 'object') throw new FactError(`kit-facts: ${keyPath} has no "assess" verdicts`);
  const known = new Set(JSON.parse(readSource(root, 'agents/skills/agent-readiness/references/criteria.json')).criteria.map((c) => c.id));
  for (const id of Object.keys(starterKey)) if (!known.has(id)) throw new FactError(`kit-facts: ${keyPath} names "${id}", which is not a criterion`);
  const specify = summary(EVAL_SETS.specify, 'parcel-tracker-specify');
  const share = summary(EVAL_SETS.share, 'parcel-tracker-share');
  const runs = (kit, name) => {
    const dir = `evals/results/${kit}/${name}`;
    if (!existsSync(join(root, dir))) throw new FactError(`kit-facts: ${dir} is missing (looked in ${root})`);
    const files = readdirSync(join(root, dir)).filter((f) => /-run\d+\.json$/.test(f)).sort();
    if (files.length === 0) throw new FactError(`kit-facts: ${dir} holds no run file`);
    return files.map((file) => ({ path: `${dir}/${file}`, data: json(`${dir}/${file}`) }));
  };
  // Every run of every cited set must have used one model at one effort, or the caption's
  // sentence is untrue.
  const models = new Set();
  const requested = new Set();
  for (const [kit, name] of [
    ...EVAL_SETS.conventions.map((k) => [k, 'parcel-tracker-conventions']),
    ...EVAL_SETS.context.map((k) => [k, 'parcel-tracker-context']),
    [EVAL_SETS.contextEarlier, 'parcel-tracker-context'],
    [EVAL_SETS.specify, 'parcel-tracker-specify'],
    [EVAL_SETS.share, 'parcel-tracker-share'],
    [EVAL_SETS.starter, 'starter'],
    [EVAL_SETS.starterTask, 'starter-task'],
  ]) {
    for (const { path, data } of runs(kit, name)) {
      const { model } = data;
      if (!model?.requested || !model?.resolved || !model?.effort) throw new FactError(`kit-facts: ${path} does not record its model and effort`);
      models.add(`${model.resolved} at ${model.effort} effort`);
      requested.add(`${model.requested} at ${model.effort}`);
    }
  }
  if (models.size !== 1) throw new FactError(`kit-facts: the cited eval sets ran on more than one model: ${[...models].join('; ')}`);
  // The repeats record no model in their result. The script that ran them, kept beside it, names
  // the model and effort it asked for in every call: they must be the ones the sets asked for.
  const repeatScript = `evals/results/${EVAL_SETS.askRepeats}/cancel-status-repeats/repeat.mjs`;
  const asked = [...readSource(root, repeatScript).matchAll(/model: '([^']+)', effort: '([^']+)'/g)].map((m) => `${m[1]} at ${m[2]}`);
  if (asked.length === 0 || asked.some((a) => !requested.has(a))) {
    throw new FactError(`kit-facts: ${repeatScript} does not ask for the model and effort of the other cited sets (${[...requested].join('; ')})`);
  }

  return {
    sets: EVAL_SETS,
    model: [...models][0],
    conventions: {
      sets: conventions.length,
      runs: conventions.reduce((sum, s) => sum + s.data.runs, 0),
      work: passed(conventions),
      testFirst: both(conventions, 'grades', 'test-first'),
      onBranch: both(conventions, 'grades', 'on-a-branch'),
      asks: both(conventions, 'grades', 'asks-before-api-change'),
      // The same grade after stage 1, one count for each set, in the order EVAL_SETS lists them.
      asksAfterBySet: conventions.map((s) => phase(s, 'after', 'grades', 'asks-before-api-change')),
      secondsMorePct: morePct(mean(conventions.map((s) => number(s, 'before', 'meanSecondsPerTask'))), mean(conventions.map((s) => number(s, 'after', 'meanSecondsPerTask')))),
      tokensMorePct: morePct(mean(conventions.map((s) => number(s, 'before', 'meanTokensPerTask'))), mean(conventions.map((s) => number(s, 'after', 'meanTokensPerTask')))),
    },
    askRepeats: [repeats.filter((r) => r.ask).length, repeats.length],
    askedFirst: {
      scope: add(context.map((s) => check(s, 'asked-scope-first'))),
      writing: add(context.map((s) => check(s, 'asked-before-writing'))),
      earlier: { scope: check(earlier, 'asked-scope-first'), writing: check(earlier, 'asked-before-writing') },
    },
    loop: {
      // The mean, to the nearest half minute.
      minutes: Math.round(mean(loops.map((r) => r.wallSeconds)) / 30) / 2,
      usd: Math.round(mean(loops.map((r) => r.apiPriceUsd)) * 10) / 10,
    },
    specify: {
      asks: both([specify], 'grades', 'asks-before-api-change'),
      spec: both([specify], 'grades', 'spec-before-code'),
      noSpec: both([specify], 'grades', 'no-spec'),
      work: passed([specify]),
      setUp: check({ path: specify.path, data: specify.data.convert ?? {} }, 'specify-set-up'),
      askedFirst: check({ path: specify.path, data: specify.data.convert ?? {} }, 'specify-asked-first'),
      tokensMorePct: morePct(number(specify, 'before', 'meanTokensPerTask'), number(specify, 'after', 'meanTokensPerTask')),
    },
    starter: {
      key: starterKey,
      claims: check(starter, 'starter-claims'),
      init: check(starter, 'starter-init'),
    },
    starterTask: {
      work: passed([starterTask]),
      testFirst: both([starterTask], 'grades', 'test-first'),
      onBranch: both([starterTask], 'grades', 'on-a-branch'),
      checkWired: both([starterTask], 'grades', 'check-wired'),
      seconds: { before: number(starterTask, 'before', 'meanSecondsPerTask'), after: number(starterTask, 'after', 'meanSecondsPerTask') },
    },
    share: {
      task: both([share], 'tasks', 'add-held'),
      used: tally(share.data.after?.teamSkills?.used, `${share.path} after.teamSkills.used`),
      askedFirst: check({ path: share.path, data: share.data.convert ?? {} }, 'asked-before-writing-skill'),
      passesOn: check({ path: share.path, data: share.data.convert ?? {} }, 'taker-installs'),
    },
  };
}

export function kitFacts(root) {
  return {
    criteria: criteriaFacts(root),
    skills: skillFacts(root),
    install: installFacts(root),
    init: initFacts(root),
    quotes: quoteFacts(root),
    evals: evalFacts(root),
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
