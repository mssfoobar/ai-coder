#!/usr/bin/env node
// The entry point: built-in commands first, then the plug.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildBundle } from '../lib/bundle.mjs';
import { checkPack, todoList } from '../lib/check.mjs';
import { fileHashes, hashFiles, skillFiles } from '../lib/hash.mjs';
import { describe, listReviews } from '../lib/reviews.mjs';
import { importBundle } from '../lib/import.mjs';
import { adoptRepo } from '../lib/adopt.mjs';
import { askMissing, DEFAULT_PACK, FORGES, initRepo } from '../lib/init.mjs';
import { installPack } from '../lib/install.mjs';
import { syncSkills } from '../lib/sync.mjs';
import { NAME, VERSION, envName, EXTENSION_PREFIX } from '../lib/name.mjs';
import { shellWord } from '../lib/shell.mjs';
import { COMMAND_NAME, findExtension, listExtensions, runExtension } from '../lib/plug.mjs';
import { importTool, packTool } from '../lib/tool.mjs';

// A shared helper for extensions: it prints one JSON object on standard output.
// That output is the contract with extensions: removing or renaming a field
// breaks them.
// With --files, also each file's own hash: what a reviewed accepted hit or
// partial file records as `fileHash`.
const hash = {
  usage: 'hash <skill folder> [--files]',
  options: { files: { type: 'boolean' } },
  required: [],
  positionals: 1,
  run: (o, [dir]) => {
    const full = resolve(dir);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      // reported below
    }
    if (!isDir) throw new Error(`${dir} is not a folder`);
    const files = skillFiles(full);
    console.log(JSON.stringify({ dir: full, hash: hashFiles(files), files: files.length, ...(o.files ? { fileHashes: fileHashes(files) } : {}) }));
  },
};

// The root pack's tool list as a to-do list. Exit 1 when anything needs doing.
const check = {
  usage: 'check --pack <file> [--json]',
  options: { pack: { type: 'string' }, json: { type: 'boolean' } },
  required: ['pack'],
  run: (o) => {
    const r = checkPack(resolve(o.pack));
    console.log(o.json ? JSON.stringify(r, null, 2) : todoList(r).join('\n'));
    if (!r.ok) process.exitCode = 1;
  },
};

// A new repository with the kit set up and no stack chosen. On a terminal it
// asks for what no flag gave; with --yes, or not on a terminal, it asks
// nothing and a missing --purpose is a usage error.
const init = {
  usage: 'init <folder> [--purpose <one sentence>] [--forge github|none] [--owner <who, and how to reach them>] [--yes] [--no-openspec] [--pack <file>]',
  options: { purpose: { type: 'string' }, owner: { type: 'string' }, forge: { type: 'string' }, yes: { type: 'boolean' }, 'no-openspec': { type: 'boolean' }, pack: { type: 'string' } },
  required: [],
  positionals: 1,
  interactive: (o) => !o.yes && process.stdin.isTTY && process.stdout.isTTY,
  usageCheck: (o) => {
    if (o.forge !== undefined && !FORGES.includes(o.forge)) return `--forge is ${FORGES.join(' or ')}`;
    if (!init.interactive(o) && !o.purpose?.trim()) return 'say what the repository is for with --purpose (nothing is asked with --yes or off a terminal)';
    return null;
  },
  run: async (o, [dir]) => {
    let answers = o;
    if (init.interactive(o)) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        answers = await askMissing(o, (q) => rl.question(q));
      } finally {
        rl.close();
      }
    }
    const r = initRepo({
      dir, purpose: answers.purpose, owner: answers.owner, forge: answers.forge ?? 'github', openspec: o['no-openspec'] !== true,
      npx: process.env[envName('NPX')] || 'npx', packFile: o.pack ? resolve(o.pack) : DEFAULT_PACK,
      scanner: process.env[envName('SCANNER')] || undefined, log: (line) => console.log(line),
    });
    for (const x of r.skills) console.log(`${x.action.padEnd(9)} ${x.name} (${x.pack})`);
    console.log(r.committed
      ? `\n${r.dir} is ready: one commit on main (${r.commit.slice(0, 12)}).`
      : `\n${r.dir} is ready, but nothing is committed: ${r.notCommitted}\nThe files are staged. Set your git name and email, then: git commit -m "chore: start the repository with ${NAME} init"`);
    console.log([
      '',
      'Next:',
      `  cd ${shellWord(r.dir)} && ./check`,
      '  When you choose a language, add its test command to ./check.',
      ...(r.openspec ? [] : ['  OpenSpec is not set up: the specify-changes skill sets it up when a change first needs a specification.']),
      r.forge === 'github'
        ? '  When you push it to GitHub, protect main: require a pull request with one approval, and the check job to pass.'
        : '  Point your CI at ./check, and protect main: require a pull request with one approval.',
    ].join('\n'));
  },
};

// An existing project moves to the shared skills layout: its .claude/skills
// folder's skills go to .agents/skills, and .claude/skills becomes the link.
const adopt = {
  usage: 'adopt [--dir <project folder>] [--own <folder of the project\'s own skills>]',
  options: { dir: { type: 'string' }, own: { type: 'string' } },
  required: [],
  run: (o) => {
    const r = adoptRepo({ dir: o.dir ?? process.cwd(), own: o.own });
    const word = { move: 'moved', relink: 'moved', drop: 'dropped' };
    for (const m of r.moved) console.log(`${word[m.kind].padEnd(9)} ${m.name}${m.kind === 'drop' ? ' (already in .agents/skills)' : ''}`);
    for (const c of r.sync.changes) console.log(`${c.action.padEnd(9)} ${c.path}${c.target ? ` ${c.action === 'moved' ? 'from' : '->'} ${c.target}` : ''}`);
    for (const p of r.sync.problems) console.log(p);
    if (r.sync.problems.length) process.exitCode = 1;
    if (r.state === 'adopted' && !r.sync.changes.length) console.log('This project already uses the shared layout; nothing to do.');
    else console.log(`\nReview and commit it as one change:\n  git add -A .agents .claude .gitattributes && git commit -m "chore: move skills to the shared .agents/skills folder"`);
  },
};

const BUILT_INS = {
  skills: {
    bundle: {
      usage: 'skills bundle --pack <file> --version <vX.Y.Z> --out <dir> [--skill <name>]... [--write-hashes]   (--manifest is another spelling of --pack)',
      options: { pack: { type: 'string' }, manifest: { type: 'string' }, version: { type: 'string' }, out: { type: 'string' }, skill: { type: 'string', multiple: true }, 'write-hashes': { type: 'boolean' } },
      required: ['version', 'out'],
      run: (o) => {
        if ((o.pack === undefined) === (o.manifest === undefined)) throw new Error('give the pack with --pack (or --manifest), once');
        const r = buildBundle({
          packFile: resolve(o.pack ?? o.manifest), version: o.version, outDir: resolve(o.out), skills: o.skill ?? [], writeHashes: o['write-hashes'] === true,
          scanner: process.env[envName('SCANNER')] || undefined, log: (line) => console.log(line),
        });
        console.log(`wrote ${r.file} (${r.size} bytes)`);
        for (const e of r.entries) console.log(`  ${e.name}  ${e.size}`);
      },
    },
    // Check each skill as a bundle does, then copy it into the project's shared
    // .agents/skills (with Claude Code's link to it) or the user's
    // ~/.claude/skills. Nothing is written unless every skill passes; a second
    // run changes nothing.
    install: {
      usage: 'skills install --pack <file> [--scope project|user] [--dir <project folder>] [--skill <name>]... [--replace]',
      options: { pack: { type: 'string' }, scope: { type: 'string' }, dir: { type: 'string' }, skill: { type: 'string', multiple: true }, replace: { type: 'boolean' } },
      required: ['pack'],
      usageCheck: (o) => {
        if (o.scope !== undefined && o.scope !== 'project' && o.scope !== 'user') return '--scope is project or user';
        if (o.scope === 'user' && o.dir !== undefined) return '--dir is for project scope only';
        return null;
      },
      run: (o) => {
        const r = installPack({
          packFile: resolve(o.pack), scope: o.scope ?? 'project', dir: o.dir ?? process.cwd(), skills: o.skill ?? [], replace: o.replace === true,
          scanner: process.env[envName('SCANNER')] || undefined, log: (line) => console.log(line),
        });
        for (const x of r.results) console.log(`${x.action.padEnd(9)} ${x.name} (${x.pack})  ${x.hash.slice(0, 12)}`);
        for (const l of r.links) if (l.action === 'linked') console.log(`linked    ${l.path} -> ${l.target} (${l.tool})`);
        for (const c of r.changes) console.log(`${c.action.padEnd(9)} ${c.path}${c.target ? ` -> ${c.target}` : ''}`);
        for (const p of r.problems) console.log(`note: ${p}`);
        console.log(`${r.results.length} skills into ${r.target}; record: ${r.record}`);
      },
    },
    // The project's shared skills folder as it should be: each tool's link,
    // a link for each of the project's own skills, no link to a skill that is
    // gone. No network, no scanner. --check writes nothing and exits 1 on any
    // problem, for CI.
    sync: {
      usage: 'skills sync [--dir <project folder>] [--own <folder of the project\'s own skills>] [--check]',
      options: { dir: { type: 'string' }, own: { type: 'string' }, check: { type: 'boolean' } },
      required: [],
      run: (o) => {
        const r = syncSkills({ dir: o.dir ?? process.cwd(), own: o.own, check: o.check === true });
        for (const c of r.changes) console.log(`${c.action.padEnd(9)} ${c.path}${c.target ? ` ${c.action === 'moved' ? 'from' : '->'} ${c.target}` : ''}`);
        for (const p of r.problems) console.log(p);
        if (r.problems.length) process.exitCode = 1;
        else if (o.check) console.log('the skills layout is in order');
      },
    },
    // Each reviewed accepted hit and partial file, and whether its file still
    // has the hash recorded at review. Prints; never writes the pack.
    reviews: {
      usage: 'skills reviews --pack <file> [--json]',
      options: { pack: { type: 'string' }, json: { type: 'boolean' } },
      required: ['pack'],
      run: (o) => {
        const work = mkdtempSync(join(tmpdir(), `${NAME}-reviews-`));
        try {
          const rows = listReviews(resolve(o.pack), { work });
          if (o.json) {
            console.log(JSON.stringify(rows, null, 2));
          } else {
            for (const r of rows) {
              console.log(`${r.state.padEnd(7)} ${r.skill}: ${describe(r)}`);
              if (r.state === 'changed') console.log(`        after re-reviewing ${r.file}, set its fileHash to ${r.current}`);
            }
            console.log(rows.length ? `${rows.filter((r) => r.state !== 'ok').length} of ${rows.length} reviews need a new review` : 'no reviewed entries in this pack');
          }
          if (rows.some((r) => r.state !== 'ok')) process.exitCode = 1;
        } finally {
          rmSync(work, { recursive: true, force: true });
        }
      },
    },
  },
  mirror: {
    import: {
      usage: 'mirror import <bundle file> --to <git address of the site\'s repository>',
      options: { to: { type: 'string' } },
      required: ['to'],
      positionals: 1,
      run: (o, [file]) => {
        const r = importBundle({ file: resolve(file), to: o.to });
        for (const line of r.lines) console.log(line);
      },
    },
  },
  tool: {
    pack: {
      usage: 'tool pack --out <dir>',
      options: { out: { type: 'string' } },
      required: ['out'],
      run: (o) => {
        const r = packTool({ outDir: resolve(o.out), log: (line) => console.log(line) });
        console.log(`wrote ${r.file} (${r.size} bytes, ${r.files} cache files; skills --version: ${r.reported})`);
      },
    },
    import: {
      usage: 'tool import <tool file> --to <folder for the npm cache>',
      options: { to: { type: 'string' } },
      required: ['to'],
      positionals: 1,
      run: (o, [file]) => {
        for (const line of importTool({ file: resolve(file), to: o.to }).lines) console.log(line);
      },
    },
  },
  init,
  adopt,
  hash,
  check,
};

// A built-in is either one command (`hash`) or a group of subcommands.
const isCommand = (entry) => typeof entry.run === 'function';
const usages = (group) => (isCommand(BUILT_INS[group]) ? [BUILT_INS[group]] : Object.values(BUILT_INS[group])).map((s) => `${NAME} ${s.usage}`);

function help() {
  const lines = [`Usage: ${NAME} <command> [options]`, '', 'Built-in commands:'];
  for (const group of Object.keys(BUILT_INS)) lines.push(...usages(group).map((u) => `  ${u}`));
  lines.push('', `Any other command runs ${EXTENSION_PREFIX}<command> from PATH. Extensions found on PATH:`);
  const found = listExtensions();
  lines.push(...(found.length ? found.map((e) => `  ${e}`) : ['  (none)']), '');
  return lines.join('\n');
}

function fail(message, code = 1) {
  process.stderr.write(`${NAME}: ${message}\n`);
  process.exit(code);
}

function runCommand(sub, rest) {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: sub.options, allowPositionals: true, strict: true });
  } catch (error) {
    fail(`${error.message}\nUsage: ${NAME} ${sub.usage}`, 2);
  }
  const missing = sub.required.filter((k) => parsed.values[k] === undefined);
  if (missing.length || parsed.positionals.length !== (sub.positionals ?? 0)) fail(`Usage: ${NAME} ${sub.usage}`, 2);
  const wrong = sub.usageCheck?.(parsed.values);
  if (wrong) fail(`${wrong}\nUsage: ${NAME} ${sub.usage}`, 2);
  try {
    const done = sub.run(parsed.values, parsed.positionals);
    if (done instanceof Promise) done.catch((error) => fail(error.message));
  } catch (error) {
    fail(error.message);
  }
}

function runBuiltIn(group, args) {
  const entry = BUILT_INS[group];
  const [subName, ...rest] = isCommand(entry) ? [null, ...args] : args;
  const sub = isCommand(entry) ? entry : Object.hasOwn(entry, subName ?? '') ? entry[subName] : null;
  if (!sub || rest.includes('--help')) {
    process.stdout.write(`${usages(group).map((u) => `Usage: ${u}`).join('\n')}\n`);
    process.exit(sub || subName === '--help' || subName === undefined ? 0 : 2);
  }
  runCommand(sub, rest);
}

const [command, ...args] = process.argv.slice(2);
if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
  process.stdout.write(help());
} else if (command === '--version') {
  console.log(`${NAME} ${VERSION}`);
} else if (Object.hasOwn(BUILT_INS, command)) {
  runBuiltIn(command, args);
} else if (!COMMAND_NAME.test(command)) {
  fail(`${JSON.stringify(command)} is not a valid command name (lowercase letters, digits and "-" only)`, 2);
} else {
  const file = findExtension(command);
  if (!file) fail(`${EXTENSION_PREFIX}${command} is not installed (no executable of that name on PATH)`);
  try {
    process.exitCode = runExtension(file, args, realpathSync(process.argv[1]));
  } catch (error) {
    fail(error.message);
  }
}
