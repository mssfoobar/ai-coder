// `aikit init`: a new repository with the kit set up and no stack chosen.
//
// 1. Refuse unless the folder is absent or empty (a `.git` with no commit is
//    fine). An existing repository is the assessment's job, not init's.
// 2. `git init` on `main`.
// 3. Install the kit's pack with `installPack`: the same fetch, hash, review
//    and scan checks as `aikit skills install`, the same record, and the same
//    layout (`.agents/skills`, with Claude Code's link to it). A skill whose
//    SKILL.md says it was renamed (`metadata.renamed-to`) is left out: such a
//    pointer exists for repositories that have the old name, not new ones.
// 4. Write the templates in `cli/templates/init/`. `AGENTS.md` takes its two
//    kit lines from the skills just installed, so it never retypes them. The
//    forge decides where the pull-request and work-item templates go, and
//    whether a CI file runs `./check`.
// 5. Run OpenSpec's set-up exactly as the installed `go-no-go` skill
//    gives it, at the version it pins (skipped with `openspec: false`).
// 6. Stage everything and make one commit with the developer's own git
//    identity. With none configured, the files stay staged.
//
// It writes no manifest, no linter or formatter settings, no container: a
// stack is the developer's choice. When a step before the commit fails, what
// init added is removed again.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPack, RECORD } from './install.mjs';
import { runGit, runGitBytes, unknownLocalConfig } from './git.mjs';
import { readRenamedTo } from './manifest.mjs';
import { NAME } from './name.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const TEMPLATES = join(here, '..', 'templates', 'init');
// The kit's own pack, beside the CLI in a clone of the kit.
export const DEFAULT_PACK = join(here, '..', '..', 'registry', 'manifest.json');

// Each file init writes, and the template it comes from. The templates carry
// `.tmpl` so that no agent reads them as this repository's own instructions.
export const FORGES = ['github', 'none'];
const COMMON = {
  'AGENTS.md': 'AGENTS.md.tmpl',
  'CLAUDE.md': 'CLAUDE.md.tmpl',
  'README.md': 'README.md.tmpl',
  '.gitignore': 'gitignore.tmpl',
  check: 'check.tmpl',
  '.claude/settings.json': 'settings.json.tmpl',
};
const BY_FORGE = {
  github: {
    '.github/pull_request_template.md': 'pull-request.md.tmpl',
    '.github/ISSUE_TEMPLATE/work-item.md': 'work-item.md.tmpl',
    '.github/workflows/check.yml': 'check.yml.tmpl',
    '.github/dependabot.yml': 'dependabot.yml.tmpl',
  },
  none: {
    'docs/pull-request-template.md': 'pull-request.md.tmpl',
    'docs/work-item-template.md': 'work-item.md.tmpl',
  },
};
const templatesFor = (forge) => ({ ...COMMON, ...BY_FORGE[forge] });
/** The files init writes from its templates for a forge. */
export const initFiles = (forge = 'github') => Object.keys(templatesFor(forge));
// What OpenSpec's set-up adds: its settings and folders, and its skills.
// What the pack's install adds: the shared skills folder and its record, Claude Code's link to it, and .gitattributes.
export const INSTALL_PATHS = [/^\.agents\/skills\//, new RegExp(`^\\.agents/${RECORD.replace(/\./g, '\\.')}$`), /^\.claude\/skills$/, /^\.gitattributes$/];
export const OPENSPEC_PATHS = [/^openspec\//, /^\.agents\/skills\/(openspec-[^/]+\/|\.openspec-target$)/, /^\.claude\/skills\/openspec-[^/]+$/];
const EXECUTABLE = ['check'];
// Per forge: where the two templates are, and the front matter a work item needs there.
const FORGE_VALUES = {
  github: { prTemplate: '`.github/pull_request_template.md`', workItem: 'the work-item template in `.github/ISSUE_TEMPLATE/`', frontMatter: '---\nname: Work item\nabout: Something to build or fix, with how we will know it is done\n---\n\n' },
  none: { prTemplate: '`docs/pull-request-template.md`', workItem: '`docs/work-item-template.md`', frontMatter: '' },
};

// Where each kit line lives: the skill, and the words just before its quote.
const LINES = {
  askFirst: { skill: 'briefing', marker: 'write this sentence as it stands' },
  specifyLine: { skill: 'go-no-go', marker: 'one line in the instructions file' },
};
// The names those two skills had before the kit renamed them, for the message
// when a pack still has only them.
const FORMERLY = { briefing: 'agent-context', 'go-no-go': 'specify-changes' };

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

/** The OpenSpec version the go-no-go skill pins, from its SKILL.md text. */
export function openspecPin(specify) {
  const v = /@fission-ai\/openspec@(\d+\.\d+\.\d+)/.exec(specify)?.[1];
  if (!v) throw new Error(`the go-no-go skill no longer pins @fission-ai/openspec to a version; ${NAME} init runs the version it pins`);
  if (!/--tools claude --scope project --profile core/.test(specify)) throw new Error(`the go-no-go skill no longer gives "init --tools claude --scope project --profile core"; ${NAME} init runs the set-up as the skill gives it`);
  return v;
}

/**
 * The questions init asks on a terminal, in order, skipping any a flag
 * answered. `ask(question)` returns the developer's answer.
 */
export async function askMissing(o, ask) {
  const out = { ...o };
  while (!oneLine(out.purpose)) out.purpose = await ask('What is this repository for? (one sentence) ');
  if (out.forge === undefined) {
    for (;;) {
      const a = oneLine(await ask('Where will it be hosted? github or none [github] ')).toLowerCase() || 'github';
      if (FORGES.includes(a)) { out.forge = a; break; }
    }
  }
  if (out.owner === undefined) out.owner = await ask('Who owns it, and how do people reach them? (Enter to skip) ');
  return out;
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
export function initRepo({ dir, purpose, owner, forge = 'github', openspec = true, npx = 'npx', packFile = DEFAULT_PACK, scanner, env = process.env, log = () => {} }) {
  if (!FORGES.includes(forge)) throw new Error(`the forge is github or none, not ${forge}`);
  const full = resolve(dir);
  const what = oneLine(purpose);
  if (!what) throw new Error('say what the repository is for in one sentence (--purpose)');
  const before = contents(full);
  const assess = 'To set up AI Coder in a repository that already exists, assess it first with the agent-readiness skill.';
  if (before && before.some((e) => e !== '.git')) throw new Error(`${full} is not empty; ${NAME} init starts a new repository. ${assess}`);
  const git = (args, opts = {}) => runGit(args, { cwd: full, env, ...opts });
  // A .git that was here before init is one init did not make. Its config can
  // name a program for git to run when init adds and commits, so anything
  // beyond a plain new repository's settings is refused, by name.
  if (before?.includes('.git')) {
    const odd = unknownLocalConfig(full, { env });
    const renew = `remove the .git folder and let ${NAME} init make a new one`;
    if (odd.length) throw new Error(`${join(full, '.git')} has git settings that ${NAME} init does not take from a .git it did not make: ${odd.join(', ')}. Remove them, or ${renew}`);
    // Its hooks would run on the developer's first commit after init. Only the samples git ships are left alone.
    const hooksDir = join(resolve(full, git(['rev-parse', '--git-common-dir']).stdout), 'hooks');
    const hooks = (contents(hooksDir) ?? []).filter((name) => !name.endsWith('.sample'));
    if (hooks.length) throw new Error(`${hooksDir} has hooks that ${NAME} init does not take from a .git it did not make: ${hooks.sort().join(', ')}. Remove them, or ${renew}`);
    // Files already staged would ride into init's commit, on disk or not (an entry can be marked to be left alone).
    // Read as bytes, untrimmed: a staged name may be nothing but a space.
    const staged = runGitBytes(['ls-files', '--cached', '-z'], { cwd: full, env }).toString('utf8').split('\0').filter(Boolean);
    if (staged.length) throw new Error(`${join(full, '.git')} already has files staged, which ${NAME} init does not take from a .git it did not make: ${staged.slice(0, 5).map((name) => JSON.stringify(name)).join(', ')}${staged.length > 5 ? ', ...' : ''}. To start over, ${renew}`);
    // Any branch or tag, not only the one HEAD names: init's commit must be the repository's first.
    if (git(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }).status === 0 || git(['for-each-ref', '--count=1']).stdout !== '') {
      throw new Error(`${full} is a repository that already has commits. ${assess}`);
    }
  }

  // Undo on failure: everything init added before the commit.
  const undo = () => {
    if (before === null) rmSync(full, { recursive: true, force: true });
    else for (const e of readdirSync(full)) if (!before.includes(e)) rmSync(join(full, e), { recursive: true, force: true });
  };
  mkdirSync(full, { recursive: true });
  let installed;
  let pin = null;
  try {
    if (before?.includes('.git')) git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
    else git(['init', '-q', '-b', 'main']);
    installed = installPack({ packFile, scope: 'project', dir: full, scanner, env, log, leaveOut: (c) => readRenamedTo(c.dir) !== null });
    const skill = (name) => {
      const file = join(installed.target, name, 'SKILL.md');
      if (existsSync(file)) return readFileSync(file, 'utf8');
      const old = installed.results.find((r) => r.name === FORMERLY[name]);
      if (old) throw new Error(`the pack has no ${name} skill, which ${NAME} init reads a line of AGENTS.md from. It has ${old.name} instead, the skill's name before the kit renamed it to ${name}, from a kit whose registry does not list ${name} yet. In ${packFile}, move the commit of the "uses" entry that takes the kit's skills to a later kit commit. If ${packFile} is a kit clone's registry/manifest.json, pull that clone. If it lists ${old.name} itself, list ${name} in its place. Or run the ${NAME} from the same kit as the pack`);
      throw new Error(`the pack has no ${name} skill; ${NAME} init needs it for AGENTS.md`);
    };
    const context = skill(LINES.askFirst.skill);
    const specify = skill(LINES.specifyLine.skill);
    pin = openspec ? openspecPin(specify) : null;
    const values = {
      ...FORGE_VALUES[forge],
      name: basename(full),
      purpose: what,
      owner: oneLine(owner) || 'Not named yet. Add who owns this repository and how to reach them.',
      ...kitLines({ context, specify }),
    };
    for (const [file, template] of Object.entries(templatesFor(forge))) {
      const to = join(full, file);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, fill(readFileSync(join(TEMPLATES, template), 'utf8'), values), { flag: 'wx' });
      if (EXECUTABLE.includes(file)) chmodSync(to, 0o755);
      log(`wrote ${file}`);
    }
    if (pin) {
      // Usage counts off for init's own run only; the team decides for theirs.
      log(`running OpenSpec ${pin}'s set-up (it records this project in your OpenSpec data folder; usage counts are off for this run)`);
      const run = spawnSync(npx, ['-y', `@fission-ai/openspec@${pin}`, 'init', '--tools', 'claude', '--scope', 'project', '--profile', 'core', '--no-animation'], { cwd: full, env: { ...env, OPENSPEC_TELEMETRY: '0' }, encoding: 'utf8' });
      if (run.error || run.status !== 0) throw new Error(`OpenSpec's set-up failed (${run.error?.message ?? `exit ${run.status}`}): ${`${run.stderr ?? ''}${run.stdout ?? ''}`.trim().split('\n').slice(-3).join(' ')}. Pass --no-openspec to skip it; the go-no-go skill can set it up later`);
      if (!existsSync(join(full, 'openspec', 'config.yaml'))) throw new Error('OpenSpec\'s set-up wrote no openspec/config.yaml');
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
  const result = { dir: full, forge, openspec: pin, files: initFiles(forge), skills: installed.results, committed: commit.status === 0 };
  if (result.committed) result.commit = git(['rev-parse', 'HEAD']).stdout;
  else result.notCommitted = (commit.stderr || commit.stdout).trim();
  return result;
}
