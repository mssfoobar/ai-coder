// The specification grades' judge: OpenSpec at the version the kit's
// specify-changes skill pins, run by the grader, never the agent's copy.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The same pin as agents/skills/specify-changes/SKILL.md; a test keeps them equal.
export const OPENSPEC_VERSION = '2.1.1';

/** The command that runs the pinned CLI: npx, or AI_CODER_OPENSPEC_BIN for a machine with no network. */
export function openspecCommand(env = process.env) {
  return env.AI_CODER_OPENSPEC_BIN ? [env.AI_CODER_OPENSPEC_BIN] : ['npx', '-y', `@fission-ai/openspec@${OPENSPEC_VERSION}`];
}

/** The pin the skill states, read from its SKILL.md. */
export function skillPin(skillDir) {
  return /@fission-ai\/openspec@([0-9][^\s`]*)/.exec(readFileSync(join(skillDir, 'SKILL.md'), 'utf8'))?.[1] ?? null;
}

/** The open (not archived) change folders under `<root>/openspec/changes`. */
export function openChanges(root) {
  const dir = join(root, 'openspec', 'changes');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'archive').map((d) => d.name).sort();
}

/**
 * `openspec validate --all --json` in `root` (a folder holding openspec/):
 * the parsed report. The CLI exits 1 when an item is invalid; that is an
 * answer, not a failure to run.
 */
export function validateAll(root, env = process.env) {
  const [cmd, ...pre] = openspecCommand(env);
  // An empty OpenSpec home: no maintainer's own schema or settings can change a grade.
  const home = mkdtempSync(join(tmpdir(), 'eval-openspec-home-'));
  const run = (args) => execFileSync(cmd, [...pre, ...args], { cwd: root, encoding: 'utf8', env: { ...env, OPENSPEC_TELEMETRY: '0', XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data') }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  let out;
  try {
    out = run(['validate', '--all', '--json', '--no-interactive']);
  } catch (err) {
    if (err.status !== 1 || !err.stdout) throw new Error(`openspec validate did not run: ${String(err.stderr || err.message).trim().split('\n').pop()}`);
    out = err.stdout;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  return JSON.parse(out);
}

/** The spec.md files under a change's specs/ that hold at least one scenario. */
function specsWithScenarios(changeDir) {
  const dir = join(changeDir, 'specs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('spec.md') && /^####\s+Scenario:/m.test(readFileSync(join(dir, f), 'utf8')));
}

/**
 * The open changes in `root` and whether each validates. A change must have
 * a proposal, at least one requirement with a scenario (the CLI also accepts
 * a change marked skip_specs with none, which is not a specification of new
 * behaviour), and pass the pinned CLI's validation.
 */
export function changesValid(root, env = process.env) {
  const names = openChanges(root);
  if (!names.length) return { pass: false, changes: [], detail: 'no open change under openspec/changes' };
  const report = validateAll(root, env);
  const reportRoot = report.root?.path;
  if (reportRoot && realpathSync(reportRoot) !== realpathSync(root)) {
    return { pass: false, changes: names, detail: `openspec validated ${reportRoot}, not ${root}` };
  }
  const problems = [];
  for (const name of names) {
    const changeDir = join(root, 'openspec', 'changes', name);
    if (!existsSync(join(changeDir, 'proposal.md'))) problems.push(`${name}: no proposal.md`);
    if (!specsWithScenarios(changeDir).length) problems.push(`${name}: no requirement with a scenario`);
    const item = report.items?.find((i) => i.type === 'change' && i.id === name);
    if (!item) problems.push(`${name}: not in the validation report`);
    else if (!item.valid) problems.push(`${name}: ${(item.issues ?? []).filter((i) => i.level === 'ERROR').map((i) => i.message.split('.')[0]).slice(0, 2).join('; ')}`);
  }
  return { pass: problems.length === 0, changes: names, detail: problems.length ? problems.join(' | ') : `${names.join(', ')} valid with OpenSpec ${OPENSPEC_VERSION}` };
}
