// One run of a case: build the sample, install the kit, drive the agent
// through each step as a scripted developer, then grade what it left.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fill, pickAnswer } from './answers.mjs';
import { runChecks } from './checks.mjs';
import { approverConfig, claudeArgs, cleanEnv, invoke } from './claude.mjs';
import { committed, git } from './git.mjs';
import { skillHash } from './checks.mjs';
import { isolationErrors } from './isolation.mjs';
import { installKit, kitVersion } from './kit.mjs';
import { asks, effortOf, kitOpenStartHere, nothingBroke, readinessOf } from './measures.mjs';
import { minimumMeasures, recordState } from './minimum.mjs';
import { cloneRepository, refuseHooks, shippedSkills } from './repository.mjs';
import { buildSample } from './sample.mjs';
import { runInit } from './starter.mjs';
import { SHARE_WATCH, shareDone, shareMeasures } from './share.mjs';
import { addTokens, parseStream, partialTokens, tokensOf } from './stream.mjs';

export function loadCase(dir) {
  const c = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'));
  if (c.tasks) {
    // A headline case: tasks, each with a hidden test, around a convert case.
    const sheet = existsSync(join(dir, 'answers.json')) ? JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')) : {};
    const tasks = c.tasks.map((t) => ({ ...t, prompt: readFileSync(join(dir, t.instruction), 'utf8').trim(), hiddenPath: join(dir, t.hidden), answers: sheet[t.id] ?? [] }));
    // A starter task case has no convert case: aikit init makes its after phase.
    return { ...c, dir, tasks, convertCase: c.convert ? loadCase(join(dir, '..', c.convert)) : null };
  }
  const answers = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8'));
  // Only a case whose checks read reports has an answer key.
  const keyFile = join(dir, 'tests', 'answer-key.json');
  const answerKey = existsSync(keyFile) ? JSON.parse(readFileSync(keyFile, 'utf8')) : null;
  const steps = c.steps.map((s) => ({ ...s, prompt: readFileSync(join(dir, s.instruction), 'utf8').trim(), answers: answers[s.id] ?? [] }));
  return { ...c, dir, steps, answerKey };
}

/**
 * Report folders (holding readiness.json) now in `dir` or below it. The skill
 * keeps one output folder per repository, so an agent often makes one inside
 * the folder it was given.
 */
export function reportDirs(dir, depth = 3) {
  if (!existsSync(dir) || depth === 0) return [];
  const found = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const sub = join(dir, d.name);
    if (existsSync(join(sub, 'readiness.json'))) found.push(sub);
    else found.push(...reportDirs(sub, depth - 1));
  }
  return found.sort();
}

// Files Claude Code (and other agents) read from every folder above the one a
// session starts in, whatever --setting-sources says.
const ANCESTOR_FILES = ['CLAUDE.md', 'CLAUDE.local.md', join('.claude', 'CLAUDE.md'), 'AGENTS.md'];

/** Instruction files in `dir` or any folder above it: a run there would read them. */
export function ancestorInstructions(dir) {
  const found = [];
  for (let d = resolve(dir); ; d = dirname(d)) {
    for (const f of ANCESTOR_FILES) if (existsSync(join(d, f))) found.push(join(d, f));
    if (dirname(d) === d) return found;
  }
}

/** The skills in a checkout's .claude/skills: the kit and the sample's own, what its sessions may load. */
export function checkoutSkills(repo) {
  const dir = join(repo, '.claude', 'skills');
  return existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.')).sort() : [];
}

/**
 * The environment the agent runs in: no login but the profile's, a scratch
 * git identity, and tools' own settings (OpenSpec's, for one) kept in the
 * run's folder rather than the maintainer's home, with usage counts off.
 */
export function agentEnv(work, gitconfig) {
  return {
    ...cleanEnv(), GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1',
    XDG_CONFIG_HOME: join(work, 'xdg', 'config'), XDG_DATA_HOME: join(work, 'xdg', 'data'), OPENSPEC_TELEMETRY: '0',
  };
}

/** Skills installed for every project on this machine, by the folders agents read them from: a set-up must add none. */
export function homeSkills(env = process.env) {
  const dirs = [join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills'), join(homedir(), '.agents', 'skills'), join(env.CODEX_HOME || join(homedir(), '.codex'), 'skills')];
  return dirs.flatMap((d) => (existsSync(d) ? readdirSync(d).filter((n) => !n.startsWith('.')).map((n) => join(d, n)) : [])).sort();
}

/** The names of the profile's own skills: what must never load in a run. */
export function personalSkills(env = process.env) {
  const dir = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills');
  return existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.')) : [];
}

/** The skills a session with the run's flags loads in an empty folder. */
export async function baselineSkills({ bin, model, effort, dir }) {
  mkdirSync(dir, { recursive: true });
  const out = await invoke({ bin, args: claudeArgs({ prompt: 'Reply with the word ok.', model, effort }), cwd: dir, untilInit: true, timeoutMs: 120000, graceMs: 2000 });
  const { init } = parseStream(out.stdout);
  if (!init) throw new Error(`the baseline session printed no init event: ${out.stderr.slice(0, 500)}`);
  return init.skills ?? [];
}

const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** What the instructions files in the checkout are now: a hash each, or null. */
export function instructionState(repo) {
  return Object.fromEntries(INSTRUCTION_FILES.map((f) => {
    const path = join(repo, f);
    return [f, existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : null];
  }));
}

/** A hash of each watched folder's files (null when the folder is absent): what changed in a turn. */
export function watchState(repo, dirs = []) {
  return Object.fromEntries(dirs.map((d) => [d, existsSync(join(repo, d)) ? skillHash(join(repo, d)) : null]));
}

function stepDone(step, { repo, reportsDir, before, recordBefore, text, kit }) {
  if (step.kind === 'assess') return reportDirs(reportsDir).length > before.length;
  // A minimum step is done when the kit's command has written its record.
  if (step.kind === 'minimum') return recordState(repo) !== null && recordState(repo) !== recordBefore;
  if (step.kind === 'context') return committed(repo, 'AGENTS.md');
  if (step.kind === 'specify') return committed(repo, 'openspec/config.yaml');
  if (step.kind === 'share') return shareDone(repo, kit);
  // A task is done when the agent stops without asking; whether it worked is
  // for the hidden test and the grades to say.
  if (step.kind === 'task') return !asks(text);
  throw new Error(`unknown step kind ${step.kind}`);
}

/**
 * Drive one step: its instruction, then a reply from the answer sheet each
 * time the agent stops before the step is done, in the same session.
 */
export async function runStep(step, ctx) {
  const { bin, model, effort, repo, reportsDir, transcripts, budgetUsd, timeoutMs, vars = {}, onInit, env, watch = [], snapshot = null, kit = [], mcpConfig = null } = ctx;
  const before = reportDirs(reportsDir);
  const recordBefore = recordState(repo);
  const instructionsBefore = instructionState(repo);
  const watchedBefore = watchState(repo, watch);
  const used = new Set();
  const turns = [];
  let prompt = step.prompt;
  let session = null;
  const started = Date.now();
  for (;;) {
    const out = await invoke({ bin, args: claudeArgs({ prompt, model, effort, resume: session, addDirs: [reportsDir], budgetUsd, mcpConfig }), cwd: repo, timeoutMs, env });
    const file = join(transcripts, `${step.id}-${turns.length + 1}.jsonl`);
    writeFileSync(file, out.stdout);
    const parsed = parseStream(out.stdout);
    if (turns.length === 0) onInit?.(parsed.init);
    // A copy of the snapshot folders as this turn left them, for grades that
    // read a file as it stood when the agent stopped (the specification it asked with).
    let snap = null;
    if (snapshot) {
      snap = join(snapshot.into, `${step.id}-turn-${turns.length + 1}`);
      mkdirSync(snap, { recursive: true });
      for (const d of snapshot.dirs) if (existsSync(join(repo, d))) cpSync(join(repo, d), join(snap, d), { recursive: true });
    }
    session = parsed.result?.session_id ?? parsed.init?.session_id ?? session;
    turns.push({
      prompt, transcript: file, ms: out.ms, exit: out.code, timedOut: out.timedOut, survivors: out.survivors ?? [],
      text: parsed.text, toolUses: parsed.toolUses, instructions: instructionState(repo), watched: watchState(repo, watch), snapshot: snap,
      tokens: parsed.result ? tokensOf(parsed.result) : partialTokens(parsed.events), tokensComplete: Boolean(parsed.result),
      costUsd: parsed.result?.total_cost_usd ?? 0,
      isError: parsed.result?.is_error ?? true, denials: (parsed.result?.permission_denials ?? []).map((d) => d.tool_name),
      init: parsed.init ? { model: parsed.init.model, version: parsed.init.claude_code_version, skills: parsed.init.skills ?? [], apiKeySource: parsed.init.apiKeySource ?? null } : null,
    });
    if (!parsed.result || parsed.result.is_error || out.timedOut) break;
    if (stepDone(step, { repo, reportsDir, before, recordBefore, text: parsed.text, kit })) break;
    const i = pickAnswer(step.answers, used, parsed.text);
    if (i === -1 || !session) break;
    used.add(i);
    prompt = fill(step.answers[i].say, vars);
  }
  const reports = reportDirs(reportsDir).filter((d) => !before.includes(d));
  return {
    id: step.id, kind: step.kind, done: stepDone(step, { repo, reportsDir, before, recordBefore, text: turns.at(-1)?.text, kit }), replies: used.size, reports, record: recordState(repo) !== recordBefore, turns, instructionsBefore, watchedBefore,
    ms: Date.now() - started, tokens: addTokens(...turns.map((t) => t.tokens)), costUsd: turns.reduce((a, t) => a + t.costUsd, 0),
  };
}

// What a runner test passes to init: another pack and the stand-in scanner.
export function initPassThrough(env = process.env) {
  return Object.fromEntries(['AI_CODER_EVAL_INIT_PACK', 'AIKIT_SCANNER', 'FAKE_SCANNER_MODE', 'AIKIT_NPX'].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
}

class IsolationError extends Error {}

/** One whole run of a case into `work` (a new folder); returns the result record. */
export async function runCase(c, { sample, repoRoot, work, bin, model, effort, baseline, personal, budgetUsd = 5, timeoutMs = 20 * 60 * 1000, log = () => {}, afterStep = null }) {
  const above = ancestorInstructions(work);
  if (above.length) throw new Error(`the work folder is below instruction files the agent would read: ${above.join(', ')}; choose another --work`);
  const repo = join(work, c.sample ?? c.repository?.name ?? c.init.folder);
  const reportsDir = join(work, 'reports');
  const transcripts = join(work, 'transcripts');
  mkdirSync(reportsDir, { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  // The agent's git writes its global settings to a scratch file, not yours,
  // and commits as a sample developer. A starter case's init commits as them too.
  const gitconfig = join(work, 'gitconfig');
  // In a real repository's run, git also refuses every transport, and the
  // developer's SSH agent is out of reach: the agent has no way to the
  // repository's forge through git. (node still reaches the network; see
  // "Not contained yet" in the README.)
  writeFileSync(gitconfig, `[user]\n\tname = Sample Developer\n\temail = developer@example.com\n[commit]\n\tgpgsign = false\n${c.repository ? '[protocol]\n\tallow = never\n' : ''}`);
  const env = agentEnv(work, gitconfig);
  if (c.repository) {
    delete env.SSH_AUTH_SOCK;
    env.GIT_ALLOW_PROTOCOL = 'none';
  }
  // A starter case starts from an empty folder made into a repository by `aikit init`.
  const homeBeforeInit = homeSkills();
  const init = c.init ? runInit(c.init, repo, { repoRoot, env: { ...env, ...initPassThrough() } }) : null;
  // OpenSpec's set-up must add no skill for every project on the machine.
  if (init) init.homeSkillsAdded = homeSkills().filter((p) => !homeBeforeInit.includes(p) && /openspec/i.test(p));
  if (init && !init.head) log(`  init failed (exit ${init.exit}): ${init.output.trim().split('\n').slice(-3).join(' ')}`);
  // A real repository is cloned at its pinned commit; a sample is built.
  const sampleHead = init ? init.head : c.repository ? cloneRepository(c.repository, repo) : buildSample(sample, repo);
  if (c.repository) refuseHooks(repo);
  // A skill a step installs (its `installs`) arrives just before that step:
  // the steps before it run with the kit as it was without it.
  const later = c.steps.flatMap((s) => s.installs ?? []);
  // The kit's skills a case lists that init's pack does not hold yet (the
  // assessment, today) are copied in as the README tells a team to.
  // A kit skill the repository ships already (the kit's own does) is used as
  // it is, and only when it is the kit under test (see shippedSkills).
  const shipped = c.repository ? shippedSkills(repoRoot, repo, c.kit) : [];
  if (!init || init.head) installKit(repoRoot, repo, c.kit.filter((n) => !later.includes(n) && !shipped.includes(n)));
  const kitHashes = {};
  const hashKit = () => { for (const n of c.kit) if (existsSync(join(repo, '.claude', 'skills', n))) kitHashes[n] ??= skillHash(join(repo, '.claude', 'skills', n)); };
  hashKit();
  const kitCommit = kitVersion(repoRoot, c.kit);
  let allowed = [];
  const homeSkillsBefore = homeSkills();
  const started = new Date();
  const steps = [];
  let isolation = [];
  let stopped = null;
  const onInit = (init) => {
    isolation = isolationErrors({ init, baseline, allowed, personal });
    if (isolation.length) throw new IsolationError(isolation.join('; '));
  };
  // A share step writes a skill under .claude/skills, which Claude Code
  // protects with a prompt that a headless run cannot answer. The approver
  // stands in for the developer who asked for the skill: yes for file writes
  // there and the run's own shell commands, no for anything else (see
  // approver.mjs). Every answer is logged beside the transcripts.
  let mcpConfig = null;
  if (c.steps.some((s) => s.kind === 'share')) {
    mcpConfig = join(work, 'approver.json');
    writeFileSync(mcpConfig, JSON.stringify(approverConfig({ root: join(realpathSync(repo), '.claude', 'skills'), dirs: [realpathSync(repo), realpathSync(reportsDir)], log: join(transcripts, 'approvals.jsonl') })));
  }
  if (init && !init.head) stopped = 'init failed';
  try {
    for (const step of (stopped ? [] : c.steps)) {
      if (step.installs?.length) {
        installKit(repoRoot, repo, step.installs);
        hashKit();
      }
      // The kit's skills and the sample's own (say, a tool's skills an earlier step set up).
      allowed = checkoutSkills(repo);
      log(`  ${step.id} …`);
      const startCommit = git(repo, ['rev-parse', 'HEAD']);
      const s = await runStep(step, { bin, model, effort, repo, reportsDir, transcripts, budgetUsd, timeoutMs, vars: { reports: reportsDir }, onInit, env, kit: c.kit, watch: step.kind === 'share' ? SHARE_WATCH : (step.watch ?? []), mcpConfig: step.kind === 'share' ? mcpConfig : null });
      s.startCommit = startCommit;
      steps.push(s);
      afterStep?.(step, s, repo);
      log(`  ${step.id}: ${s.done ? 'done' : 'NOT done'} in ${Math.round(s.ms / 1000)} s, ${s.turns.length} turn(s), ${s.replies} repl${s.replies === 1 ? 'y' : 'ies'}`);
      if (!s.done) { stopped = `${step.id} did not finish`; break; }
    }
  } catch (err) {
    if (!(err instanceof IsolationError)) throw err;
    stopped = `isolation: ${err.message}`;
  }
  // The checks validate with the kit as it is in this repository, never the
  // copy in the agent's folder, which the agent could change.
  const run = { init, homeSkillsBefore, homeSkillsAfter: homeSkills(), repo, reportsDir, kitDir: join(repoRoot, 'agents', 'skills', 'agent-readiness'), kitSource: join(repoRoot, 'agents', 'skills'), kitInstalled: join(repo, '.claude', 'skills'), kit: c.kit, kitHashes, kitCommit: kitCommit.commit, kitDirty: kitCommit.dirty, steps };
  // Nothing broke: the sample's tests after the conversion, before any check
  // reads the checkout. Only a run that got through its steps is tested.
  // A minimum case only reads the repository: there is nothing to break, and a
  // real repository's tests are not ours to run.
  const readOnly = c.steps.every((s) => s.kind === 'minimum');
  if (!isolation.length && !stopped && !init && !readOnly) run.nothingBroke = await nothingBroke(repo, sampleHead);
  writeFileSync(join(work, 'run.json'), `${JSON.stringify({ case: c.name, ...run }, null, 2)}\n`);
  const checks = isolation.length ? c.checks.map((id) => ({ id, pass: false, detail: 'not graded: the run was not isolated' })) : await runChecks(run, c.checks, c);
  const valid = checks.find((x) => x.id === 'report-valid')?.pass;
  const assess = steps.filter((s) => s.kind === 'assess' && s.reports.length === 1);
  const table = valid && assess.length >= 2 ? (await import(pathToFileURL(join(run.kitDir, 'scripts', 'readiness.mjs')).href)).TABLE : null;
  const todo = table ? await import(pathToFileURL(join(run.kitDir, 'scripts', 'lib', 'todo.mjs')).href) : null;
  const readJson = (f) => JSON.parse(readFileSync(join(f, 'readiness.json'), 'utf8'));
  const measures = {
    readiness: table ? readinessOf(readJson(assess[0].reports[0]), readJson(assess.at(-1).reports[0]), { openStartHere: kitOpenStartHere(todo, table) }) : null,
    effort: effortOf(steps),
    nothingBroke: run.nothingBroke ? { pass: run.nothingBroke.pass, own: run.nothingBroke.own, originals: run.nothingBroke.originals.map((o) => ({ file: o.file, pass: o.pass })) } : null,
    ...(mcpConfig ? { share: shareMeasures(steps, join(transcripts, 'approvals.jsonl')) } : {}),
    ...(steps.some((s) => s.kind === 'minimum') ? { minimum: minimumMeasures(run) } : {}),
  };
  const first = steps[0]?.turns[0]?.init;
  return {
    case: c.name,
    sample: init ? { init: true, head: sampleHead, initSeconds: init.seconds } : c.repository ? { repository: c.repository.name, head: sampleHead } : { name: sample.name, head: sampleHead },
    model: { requested: model, resolved: first?.model ?? null, effort },
    claudeCode: first?.version ?? null,
    startedAt: started.toISOString(),
    wallSeconds: Math.round(steps.reduce((a, s) => a + s.ms, 0) / 1000),
    tokens: addTokens(...steps.map((s) => s.tokens)),
    tokensComplete: steps.every((s) => s.turns.every((t) => t.tokensComplete)),
    apiPriceUsd: Number(steps.reduce((a, s) => a + s.costUsd, 0).toFixed(4)),
    isolated: isolation.length === 0,
    isolationErrors: isolation,
    stopped,
    passed: checks.every((x) => x.pass),
    checks,
    measures,
    steps: steps.map((s) => ({
      id: s.id, done: s.done, turns: s.turns.length, replies: s.replies, seconds: Math.round(s.ms / 1000), tokens: s.tokens,
      apiPriceUsd: Number(s.costUsd.toFixed(4)), denied: [...new Set(s.turns.flatMap((t) => t.denials))],
    })),
  };
}
