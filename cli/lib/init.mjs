// `aikit init`: a new repository with the kit set up and no stack chosen.
//
// 1. Refuse unless the folder is absent or empty (a `.git` with no commit is
//    fine). An existing repository is the assessment's job, not init's.
// 2. `git init` on `main`.
// 3. Install the kit's pack with `installPack`: the same fetch, hash, review
//    and scan checks as `aikit skills install`, and the same record.
// 4. Write the templates in `cli/templates/init/`. `AGENTS.md` takes its two
//    kit lines from the skills just installed, so it never retypes them.
// 5. Stage everything and make one commit with the developer's own git
//    identity. With none configured, the files stay staged.
//
// It writes no manifest, no linter or formatter settings, no container: a
// stack is the developer's choice. When a step before the commit fails, what
// init added is removed again.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPack } from './install.mjs';
import { runGit } from './git.mjs';
import { NAME } from './name.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const TEMPLATES = join(here, '..', 'templates', 'init');
// The kit's own pack, beside the CLI in a clone of the kit.
export const DEFAULT_PACK = join(here, '..', '..', 'registry', 'manifest.json');

// Each file init writes, and the template it comes from. The templates carry
// `.tmpl` so that no agent reads them as this repository's own instructions.
const TEMPLATE_OF = {
  'AGENTS.md': 'AGENTS.md.tmpl',
  'CLAUDE.md': 'CLAUDE.md.tmpl',
  'README.md': 'README.md.tmpl',
  '.gitignore': 'gitignore.tmpl',
  check: 'check.tmpl',
};
export const INIT_FILES = Object.keys(TEMPLATE_OF);
const EXECUTABLE = ['check'];

// Where each kit line lives: the skill, and the words just before its quote.
const LINES = {
  askFirst: { skill: 'agent-context', marker: 'write this sentence as it stands' },
  specifyLine: { skill: 'specify-changes', marker: 'one line in the instructions file' },
};

// The quoted paragraph (`> ...`) within four lines after `marker`, as one line.
function quoteAfter(text, skill, marker) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.includes(marker));
  const start = at < 0 ? -1 : lines.findIndex((l, i) => i > at && /^\s*>/.test(l));
  if (start < 0 || start - at > 4) throw new Error(`the ${skill} skill no longer holds a quoted line after "${marker}"; ${NAME} init reads its line for AGENTS.md from there`);
  const quote = [];
  for (let i = start; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
  return quote.join(' ').replace(/\s+/g, ' ').trim();
}

/** The two lines AGENTS.md takes from the kit's skills, given each skill's SKILL.md text. */
export function kitLines({ context, specify }) {
  return {
    askFirst: quoteAfter(context, LINES.askFirst.skill, LINES.askFirst.marker),
    specifyLine: quoteAfter(specify, LINES.specifyLine.skill, LINES.specifyLine.marker),
  };
}

function fill(template, values) {
  const out = template.replace(/\{\{(\w+)\}\}/g, (all, key) => {
    if (!Object.hasOwn(values, key)) throw new Error(`template value ${key} is not set`);
    return values[key];
  });
  return out;
}

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// What is in the folder now: null when it does not exist.
function contents(dir) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isDirectory()) throw new Error(`${dir} is not a folder`);
  return readdirSync(dir);
}

/**
 * Make a new repository in `dir`. `purpose` is one sentence; `owner` is who
 * owns it and how to reach them (optional). Returns { dir, files, skills,
 * committed, commit, notCommitted }.
 */
export function initRepo({ dir, purpose, owner, packFile = DEFAULT_PACK, scanner, env = process.env, log = () => {} }) {
  const full = resolve(dir);
  const what = oneLine(purpose);
  if (!what) throw new Error('say what the repository is for in one sentence (--purpose)');
  const before = contents(full);
  const assess = 'To set up AI Coder in a repository that already exists, assess it first with the agent-readiness skill.';
  if (before && before.some((e) => e !== '.git')) throw new Error(`${full} is not empty; ${NAME} init starts a new repository. ${assess}`);
  const git = (args, opts = {}) => runGit(args, { cwd: full, env, ...opts });
  if (before?.includes('.git') && git(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }).status === 0) {
    throw new Error(`${full} is a repository that already has commits. ${assess}`);
  }

  // Undo on failure: everything init added before the commit.
  const undo = () => {
    if (before === null) rmSync(full, { recursive: true, force: true });
    else for (const e of readdirSync(full)) if (!before.includes(e)) rmSync(join(full, e), { recursive: true, force: true });
  };
  mkdirSync(full, { recursive: true });
  let installed;
  try {
    if (before?.includes('.git')) git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
    else git(['init', '-q', '-b', 'main']);
    installed = installPack({ packFile, scope: 'project', dir: full, scanner, env, log });
    const skill = (name) => {
      const file = join(full, '.claude', 'skills', name, 'SKILL.md');
      if (!existsSync(file)) throw new Error(`the pack has no ${name} skill; ${NAME} init needs it for AGENTS.md`);
      return readFileSync(file, 'utf8');
    };
    const values = {
      name: basename(full),
      purpose: what,
      owner: oneLine(owner) || 'Not named yet. Add who owns this repository and how to reach them.',
      ...kitLines({ context: skill(LINES.askFirst.skill), specify: skill(LINES.specifyLine.skill) }),
    };
    for (const [file, template] of Object.entries(TEMPLATE_OF)) {
      const to = join(full, file);
      writeFileSync(to, fill(readFileSync(join(TEMPLATES, template), 'utf8'), values), { flag: 'wx' });
      if (EXECUTABLE.includes(file)) chmodSync(to, 0o755);
      log(`wrote ${file}`);
    }
    git(['add', '-A']);
    // Executable in the commit too: where git ignores file modes (Windows), it would record 644.
    for (const file of EXECUTABLE) git(['update-index', '--chmod=+x', '--', file]);
  } catch (error) {
    undo();
    throw error;
  }

  // Only the developer's own identity: never one git guesses from the host.
  const commit = git(['-c', 'user.useConfigOnly=true', 'commit', '-q', '-m', `chore: start the repository with ${NAME} init`], { allowFail: true });
  const result = { dir: full, files: [...INIT_FILES], skills: installed.results, committed: commit.status === 0 };
  if (result.committed) result.commit = git(['rev-parse', 'HEAD']).stdout;
  else result.notCommitted = (commit.stderr || commit.stdout).trim();
  return result;
}
