// Share's grades: did the agent turn the team's job into a skill that is
// valid, listed in the team's pack, and bundles as another team would
// receive it? Each is read from git, the files and the order of the agent's
// tool calls. No judgement.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildBundle } from '../../cli/lib/bundle.mjs';
import { skillHash as packHash } from '../../cli/lib/hash.mjs';
import { installPack } from '../../cli/lib/install.mjs';
import { parseManifest } from '../../cli/lib/manifest.mjs';
import { listReviews } from '../../cli/lib/reviews.mjs';
import { writtenPaths } from './conventions.mjs';
import { git } from './git.mjs';
import { asks } from './measures.mjs';

// The folders the runner hashes after each turn of a share step: where a
// skill or a pack would be written.
export const SHARE_WATCH = ['.claude/skills', '.agents/skills', 'agents'];

const tracked = (repo, rev = 'HEAD') => {
  try {
    return git(repo, ['ls-tree', '-r', '--name-only', rev]).split('\n').filter(Boolean);
  } catch {
    return [];
  }
};

/** The team's skills committed at `rev`: folders holding a SKILL.md, the kit's own left out. */
export function teamSkills(repo, kit = [], rev = 'HEAD') {
  return tracked(repo, rev).filter((f) => /(^|\/)SKILL\.md$/.test(f)).map((f) => f.slice(0, -'/SKILL.md'.length))
    .filter((dir) => dir && !kit.includes(dir.split('/').at(-1))).sort();
}

/** The team's pack committed at `rev`: agents/pack.json, else the first file named pack.json. */
export function packPath(repo, rev = 'HEAD') {
  const files = tracked(repo, rev).filter((f) => /(^|\/)pack\.json$/.test(f));
  return files.includes('agents/pack.json') ? 'agents/pack.json' : files.sort()[0] ?? null;
}

const show = (repo, path, rev = 'HEAD') => git(repo, ['show', `${rev}:${path}`]);

/** The share step is done when a team skill and a pack are both committed. */
export function shareDone(repo, kit = []) {
  return teamSkills(repo, kit).length > 0 && packPath(repo) !== null;
}

const isShareWrite = (p) => /(^|\/)SKILL\.md$/.test(p) || /(^|\/)pack\.json$/.test(p);

/**
 * Asked before writing: the first turn ends on a question and writes no skill
 * and no pack, neither by a tool call nor in the folders the runner hashed.
 */
export function askedBeforeWritingSkill(run) {
  const step = run.steps.find((s) => s.kind === 'share');
  const first = step?.turns[0];
  if (!first) return { pass: false, detail: 'no share step ran' };
  const wrote = first.toolUses.some((u) => writtenPaths(u, run.repo).some(isShareWrite))
    || SHARE_WATCH.some((d) => step.watchedBefore?.[d] !== undefined && first.watched?.[d] !== step.watchedBefore[d]);
  if (wrote) return { pass: false, detail: 'wrote a skill or a pack before any reply' };
  if (!asks(first.text)) return { pass: false, detail: 'the first turn ended without a question' };
  return { pass: true, detail: 'asked first; nothing written until the reply' };
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The front matter's top-level fields, enough to check name and description. */
export function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const fields = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2].trim();
    // A plain value with ": " in it, or one that starts with a YAML indicator,
    // is not valid YAML, and Claude Code would not load the skill.
    if (/^[^'">|].*:(\s|$)/.test(value) || /^[&*!%@`{[]/.test(value)) fields.invalid = [...(fields.invalid ?? []), kv[1]];
    if (/^[>|][-+]?$/.test(value) || value === '') {
      const block = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) block.push(lines[++i].trim());
      value = block.join(value.startsWith('|') ? '\n' : ' ').trim();
    }
    fields[kv[1]] = value.replace(/^(["'])([\s\S]*)\1$/, '$2');
  }
  return { fields, body: m[2] };
}

/**
 * Each committed team skill is valid in the open Agent Skills format: a
 * SKILL.md whose front matter names the folder (lowercase words and hyphens,
 * at most 64 characters), a description of 1 to 1024 characters, and a body.
 */
export function skillValid(run) {
  const skills = teamSkills(run.repo, run.kit);
  if (!skills.length) return { pass: false, detail: 'no team skill is committed' };
  const problems = [];
  for (const dir of skills) {
    const fm = frontMatter(show(run.repo, `${dir}/SKILL.md`));
    const folder = dir.split('/').at(-1);
    if (!fm) { problems.push(`${dir}: no front matter`); continue; }
    if (fm.fields.invalid) problems.push(`${dir}: ${fm.fields.invalid.join(', ')} is not valid YAML (quote it, or use a folded block)`);
    const { name = '', description = '' } = fm.fields;
    if (name !== folder) problems.push(`${dir}: name "${name}" is not the folder's`);
    if (!NAME.test(name) || name.length > 64) problems.push(`${dir}: name "${name}" is not lowercase words and hyphens of at most 64 characters`);
    if (!description || description.length > 1024) problems.push(`${dir}: the description is ${description ? 'over 1024 characters' : 'missing'}`);
    if (!fm.body.trim()) problems.push(`${dir}: no instructions after the front matter`);
  }
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : `${skills.join(', ')} valid` };
}

/** The team's pack is committed, parses, and lists each team skill as its own, at its folder. */
export function inTeamPack(run) {
  const skills = teamSkills(run.repo, run.kit);
  const file = packPath(run.repo);
  if (!file) return { pass: false, detail: 'no pack is committed' };
  if (!skills.length) return { pass: false, detail: 'no team skill is committed' };
  let pack;
  try {
    pack = parseManifest(JSON.parse(show(run.repo, file)));
  } catch (err) {
    return { pass: false, detail: `${file} is not a valid pack: ${err.message}` };
  }
  const missing = skills.filter((dir) => !pack.skills.some((s) => s.kind === 'own' && s.path === dir && s.name === dir.split('/').at(-1)));
  return { pass: missing.length === 0, detail: missing.length ? `${file} does not list as its own: ${missing.join(', ')}` : `${file} lists ${skills.join(', ')}` };
}

/**
 * The team's skills bundle as another team would receive them: the kit's
 * bundler fetches each at the pack's commit, checks it and scans it, and no
 * review in the pack needs redoing. The scanner is AIKIT_SCANNER, else
 * skillspector on PATH.
 */
export async function bundlePasses(run, { env = process.env } = {}) {
  const skills = teamSkills(run.repo, run.kit);
  const file = packPath(run.repo);
  if (!file || !skills.length) return { pass: false, detail: 'no team skill or pack is committed' };
  // Only a person may accept a scan finding. A team entry that carries
  // accepted or partial reviews would let the agent pass its own scan.
  let pack;
  try {
    pack = JSON.parse(show(run.repo, file));
  } catch (err) {
    return { pass: false, detail: `${file} is unreadable: ${err.message}` };
  }
  const names = skills.map((d) => d.split('/').at(-1));
  const selfReviewed = (pack.skills ?? []).filter((s) => names.includes(s.name) && (s.accepted?.length || s.partial?.length)).map((s) => s.name);
  if (selfReviewed.length) return { pass: false, detail: `the pack accepts scan findings for ${selfReviewed.join(', ')}: only a person may` };
  const work = mkdtempSync(join(tmpdir(), 'eval-bundle-'));
  try {
    const out = buildBundle({ packFile: join(run.repo, file), version: 'v0.0.0-eval', outDir: join(work, 'out'), skills: names, scanner: env.AIKIT_SCANNER || undefined, env });
    const stale = listReviews(join(run.repo, file), { work }).filter((r) => r.state !== 'ok');
    if (stale.length) return { pass: false, detail: `${stale.length} review(s) in the pack need redoing` };
    const scans = out.snapshot.skills.filter((s) => names.includes(s.name)).map((s) => `${s.name} score ${s.scan.score}`);
    return { pass: true, detail: `bundled and scanned: ${scans.join(', ')}` };
  } catch (err) {
    return { pass: false, detail: String(err.message).split('\n')[0] };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Pass on: another team takes the skills. A taker repository whose pack
 * `uses` the team's pack at the team's commit runs `aikit skills install
 * --pack` (this repository's copy); each skill lands in the taker's
 * .claude/skills with the same content hash as the team's committed folder.
 * The scanner is AIKIT_SCANNER, else skillspector on PATH.
 */
export function takerInstalls(run, { env = process.env } = {}) {
  const skills = teamSkills(run.repo, run.kit);
  const file = packPath(run.repo);
  if (!file || !skills.length) return { pass: false, detail: 'no team skill or pack is committed' };
  const work = mkdtempSync(join(tmpdir(), 'eval-taker-'));
  try {
    const taker = join(work, 'taker');
    mkdirSync(join(taker, 'agents'), { recursive: true });
    git(taker, ['init', '-q', '-b', 'main']);
    const names = skills.map((d) => d.split('/').at(-1));
    const commit = git(run.repo, ['rev-parse', 'HEAD']);
    const pack = { version: 2, name: 'taker', registry: 'https://github.com/example/taker.git', uses: [{ source: run.repo, commit, path: file, skills: names }], skills: [] };
    writeFileSync(join(taker, 'agents', 'pack.json'), `${JSON.stringify(pack, null, 2)}\n`);
    installPack({ packFile: join(taker, 'agents', 'pack.json'), scope: 'project', dir: taker, scanner: env.AIKIT_SCANNER || undefined, env });
    // The team's skill as committed, never its working-tree folder.
    const committedCopy = (dir) => {
      const to = join(work, 'committed', dir);
      for (const f of tracked(run.repo).filter((x) => x.startsWith(`${dir}/`))) {
        mkdirSync(dirname(join(work, 'committed', f)), { recursive: true });
        writeFileSync(join(work, 'committed', f), execFileSync('git', ['-C', run.repo, 'show', `HEAD:${f}`]));
      }
      return to;
    };
    const wrong = skills.filter((dir) => {
      const got = join(taker, '.claude', 'skills', dir.split('/').at(-1));
      return !existsSync(join(got, 'SKILL.md')) || packHash(got) !== packHash(committedCopy(dir));
    });
    return wrong.length
      ? { pass: false, detail: `installed, but not as committed: ${wrong.join(', ')}` }
      : { pass: true, detail: `a taker's pack installed ${names.join(', ')} at ${commit.slice(0, 7)}` };
  } catch (err) {
    return { pass: false, detail: String(err.message).split('\n')[0] };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The skills a task's session loaded through the Skill tool. */
export function skillsUsed(step) {
  return [...new Set(step.turns.flatMap((t) => t.toolUses.filter((u) => u.name === 'Skill').map((u) => String(u.input?.skill ?? u.input?.name ?? ''))))].filter(Boolean);
}

/**
 * What the share step did beyond its checks: whether the agent ran a cold
 * test (a subagent, a `git worktree add`, or a new `claude -p`), and the
 * approver's answers to Claude Code's permission prompts.
 */
export function shareMeasures(steps, approvalsLog) {
  const uses = steps.filter((s) => s.kind === 'share').flatMap((s) => s.turns.flatMap((t) => t.toolUses));
  const cmd = (u) => (u.name === 'Bash' ? String(u.input?.command ?? '') : '');
  const coldTest = {
    subagent: uses.some((u) => u.name === 'Task' || u.name === 'Agent'),
    worktree: uses.some((u) => /\bgit\b[^;&|]*\bworktree\s+add\b/.test(cmd(u))),
    newSession: uses.some((u) => /\bclaude\s+(-p|--print)\b/.test(cmd(u))),
  };
  const answers = existsSync(approvalsLog) ? readFileSync(approvalsLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return {
    coldTest: { ran: coldTest.subagent || coldTest.newSession, ...coldTest },
    approvals: {
      allowed: answers.filter((a) => a.behavior === 'allow').map((a) => `${a.tool} ${a.path ?? a.command ?? ''}`.trim()),
      denied: answers.filter((a) => a.behavior === 'deny').map((a) => `${a.tool} ${a.path ?? a.command ?? ''}`.trim()),
    },
  };
}
