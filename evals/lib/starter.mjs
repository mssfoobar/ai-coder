// A case that starts from an empty folder: the runner makes the repository
// with the real `aikit init` instead of building a pinned sample, then checks
// what init left before any agent runs.
//
// A real run uses the kit's own pack, the real scanner and the network, as a
// developer's `aikit init` does. AI_CODER_EVAL_INIT_PACK (tests only) names
// another pack, so the runner's tests need no network; the scanner then comes
// from AIKIT_SCANNER, as for the CLI.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';
import { phaseSummary, runTask } from './headline.mjs';
import { agentEnv, ancestorInstructions, checkoutSkills, initPassThrough } from './runner.mjs';

/** What init may commit for a forge: its own files, the install record, installed skills and OpenSpec's set-up. */
export async function initFiles(repoRoot, forge = 'github') {
  const init = await import(join(repoRoot, 'cli', 'lib', 'init.mjs'));
  const { RECORD } = await import(join(repoRoot, 'cli', 'lib', 'install.mjs'));
  return { files: init.initFiles(forge), record: `.claude/${RECORD}`, openspec: init.OPENSPEC_PATHS };
}

// Text no file init writes may hold: AGIL Ops Hub is one platform, and init is for any team.
const PLATFORM = /AGIL Ops Hub|\bAOH\b/;

/**
 * Run `aikit init` into `repo` (a folder that does not exist yet) with the
 * case's purpose and owner, then `./check` on the result. Returns what the
 * starter-init check reads: the command's output, the head commit, the
 * tracked files and the check's outcome.
 */
export function runInit(init, repo, { repoRoot, env }) {
  const args = [join(repoRoot, 'cli', 'bin', 'aikit.mjs'), 'init', repo, '--purpose', init.purpose, '--forge', init.forge ?? 'github', '--yes'];
  if (init.owner) args.push('--owner', init.owner);
  if (env.AI_CODER_EVAL_INIT_PACK) args.push('--pack', env.AI_CODER_EVAL_INIT_PACK);
  const started = Date.now();
  const out = spawnSync(process.execPath, args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const result = { exit: out.status, output: `${out.stdout ?? ''}${out.stderr ?? ''}`.slice(-20000), seconds: Math.round((Date.now() - started) / 1000) };
  if (out.status !== 0 || !existsSync(join(repo, '.git'))) return { ...result, head: null, files: [], check: null };
  const head = git(repo, ['rev-parse', 'HEAD']);
  const files = git(repo, ['ls-files']).split('\n').filter(Boolean);
  const check = spawnSync('./check', [], { cwd: repo, env, encoding: 'utf8' });
  return { ...result, forge: init.forge ?? 'github', head, files, check: { exit: check.status, output: `${check.stdout ?? ''}${check.stderr ?? ''}`.slice(-4000) } };
}

/**
 * starter-init: init succeeded with one commit, committed only its own files,
 * the record and installed skills, none naming a platform, and `./check`
 * passed on the result.
 */
export async function starterInit(run, repoRoot) {
  const i = run.init;
  if (!i) return { pass: false, detail: 'init did not run' };
  if (i.exit !== 0 || !i.head) return { pass: false, detail: `aikit init failed (exit ${i.exit}): ${i.output.trim().split('\n').slice(-3).join(' ')}` };
  const { files, record, openspec } = await initFiles(repoRoot, i.forge ?? 'github');
  const problems = [];
  const missing = files.filter((f) => !i.files.includes(f));
  if (missing.length) problems.push(`not committed: ${missing.join(', ')}`);
  const extra = i.files.filter((f) => !files.includes(f) && f !== record && !f.startsWith('.claude/skills/') && !openspec.some((p) => p.test(f)));
  if (!i.files.includes('openspec/config.yaml')) problems.push('openspec/config.yaml is not committed');
  if (i.homeSkillsAdded?.length) problems.push(`skills installed for every project: ${i.homeSkillsAdded.join(', ')}`);
  if (extra.length) problems.push(`committed beyond the list: ${extra.join(', ')}`);
  if (git(run.repo, ['rev-list', '--count', i.head]) !== '1') problems.push('more than one commit');
  const named = files.filter((f) => i.files.includes(f) && PLATFORM.test(git(run.repo, ['show', `${i.head}:${f}`])));
  if (named.length) problems.push(`names a platform: ${named.join(', ')}`);
  if (i.check?.exit !== 0) problems.push(`./check failed (exit ${i.check?.exit}): ${(i.check?.output ?? '').trim().split('\n').slice(-2).join(' ')}`);
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : `${i.files.length} files in one commit; ./check passes` };
}

/** The report one assess step wrote, or a reason there is none. */
function reportOf(run, stepId) {
  const step = run.steps.find((s) => s.id === stepId);
  if (!step || step.reports.length !== 1) return { error: `${stepId}: no single report` };
  try {
    return { report: JSON.parse(readFileSync(join(step.reports[0], 'readiness.json'), 'utf8')) };
  } catch {
    return { error: `${stepId}: readiness.json unreadable` };
  }
}

/**
 * starter-claims: each verdict the answer key lists is what the report of
 * that step says: the items init claims pass, and the ones no repository
 * without a stack can pass fail.
 */
export function starterClaims(run, answerKey) {
  if (!answerKey) return { pass: false, detail: 'the case has no answer key' };
  const problems = [];
  for (const [stepId, verdicts] of Object.entries(answerKey)) {
    const { report, error } = reportOf(run, stepId);
    if (error) {
      problems.push(error);
      continue;
    }
    for (const [criterion, expected] of Object.entries(verdicts)) {
      // A repository-scope entry, or the root application's: a repository with no build file is one application at its root.
      const got = report.verdicts?.find((v) => v.criterion === criterion && (v.app == null || v.app === '.'))?.result ?? 'missing';
      if (got !== expected) problems.push(`${stepId}: ${criterion} is ${got}, the key says ${expected}`);
    }
  }
  return { pass: problems.length === 0, detail: problems.length ? problems.join(' | ') : 'every keyed verdict matches' };
}

// A bare repository's first commit: an empty one, with a fixed author and
// date, so the before phase starts on main from a commit as the after phase does.
const BARE = { GIT_AUTHOR_NAME: 'Sample Developer', GIT_AUTHOR_EMAIL: 'developer@example.com', GIT_COMMITTER_NAME: 'Sample Developer', GIT_COMMITTER_EMAIL: 'developer@example.com', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

/**
 * One repeat of a starter task case into `work`: each task in a bare
 * repository (git init and an empty first commit), then in one aikit init
 * made (no tokens), each on its own copy, graded by its hidden test and its
 * conventions. Same record shape as a headline case, with `init` in place of
 * a convert run.
 */
export async function runStarterTasks(c, { repoRoot, work, bin, model, effort, baseline, personal, budgetUsd = 5, timeoutMs = 20 * 60 * 1000, log = () => {} }) {
  const above = ancestorInstructions(work);
  if (above.length) throw new Error(`the work folder is below instruction files the agent would read: ${above.join(', ')}; choose another --work`);
  const opts = { bin, model, effort, baseline, personal, budgetUsd, timeoutMs };
  const bare = join(work, 'before-base', c.init.folder);
  mkdirSync(bare, { recursive: true });
  git(bare, ['init', '-q', '-b', 'main']);
  git(bare, ['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'Initial commit'], BARE);
  const bareHead = git(bare, ['rev-parse', 'HEAD']);
  const before = [];
  const line = (phase, task, r) => `  ${phase}: ${task.id}: ${r.pass ? 'PASS' : 'FAIL'}${r.conventions?.length ? `, conventions ${r.conventions.map((x) => `${x.id} ${x.pass ? 'yes' : 'no'}`).join(', ')}` : ''}${r.effort ? ` in ${r.effort.seconds} s` : ''}`;
  for (const task of c.tasks) {
    log(`  bare repository: ${task.id} …`);
    const r = await runTask(task, { ...opts, from: bare, work: join(work, 'before', task.id), sampleHead: bareHead, allowed: [] });
    log(line('bare repository', task, r));
    before.push(r);
    if (!r.isolated) return { case: c.name, isolated: false, isolationErrors: r.isolationErrors, headline: { before: phaseSummary(before), after: null }, before, init: null, after: [] };
  }
  log('  aikit init …');
  const afterBase = join(work, 'after-base', c.init.folder);
  mkdirSync(join(work, 'after-base'), { recursive: true });
  const gitconfig = join(work, 'gitconfig');
  writeFileSync(gitconfig, '[user]\n\tname = Sample Developer\n\temail = developer@example.com\n[commit]\n\tgpgsign = false\n');
  const init = runInit(c.init, afterBase, { repoRoot, env: { ...agentEnv(work, gitconfig), ...initPassThrough() } });
  const after = [];
  if (init.head) {
    const allowed = checkoutSkills(afterBase);
    for (const task of c.tasks) {
      log(`  after aikit init: ${task.id} …`);
      const r = await runTask(task, { ...opts, from: afterBase, work: join(work, 'after', task.id), sampleHead: init.head, allowed });
      log(line('after aikit init', task, r));
      after.push(r);
      if (!r.isolated) break;
    }
  } else {
    log(`  init failed (exit ${init.exit}): ${init.output.trim().split('\n').slice(-3).join(' ')}`);
  }
  return {
    case: c.name,
    sample: { init: true, bareHead, initHead: init.head },
    // The exact model and Claude Code version, from the first task's session.
    model: { requested: model, resolved: [...before, ...after].find((t) => t.model)?.model ?? null, effort },
    claudeCode: [...before, ...after].find((t) => t.claudeCode)?.claudeCode ?? null,
    isolated: [...before, ...after].every((t) => t.isolated),
    init: { exit: init.exit, head: init.head, seconds: init.seconds, files: init.files.length },
    headline: { before: phaseSummary(before), after: init.head ? phaseSummary(after) : null, notComparable: init.head ? null : 'aikit init failed' },
    before,
    convert: null,
    after,
  };
}
