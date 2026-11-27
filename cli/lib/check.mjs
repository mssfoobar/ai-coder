// `aikit check --pack <file>`: run the root pack's tool list and say what needs
// doing. Only the pack you point at: a used pack's tools describe its own
// project, and they name programs to run. No network: `uses` is never read.
//
// Each tool runs by its bare name from PATH, with its one version argument (the
// loader allows nothing else), no shell, from an empty folder, under a time limit. Its version is the first N.N or N.N.N in its standard output,
// then its standard error, compared as numbers with `minVersion`. The `install`
// text is printed, never run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMMAND, loadManifest, MIN_VERSION } from './manifest.mjs';
import { NAME } from './name.mjs';

export const TIMEOUT_MS = 5000;
const VERSION = /(\d+)\.(\d+)(?:\.(\d+))?/;

const parts = (v) => {
  const m = VERSION.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
};

// Negative when a is older than b, as numbers part by part.
export function compareVersions(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// The version in a tool's output: standard output first, then standard error.
// By default the first N.N or N.N.N; with a tool's `versionPattern`, its one
// capturing group at the first match, which must itself look like a version.
// A pattern exists for tools whose first number is not their own, such as
// govulncheck, which prints Go's version first.
export function readVersion(stdout, stderr, pattern) {
  const re = pattern ? new RegExp(pattern) : null;
  for (const text of [stdout, stderr]) {
    if (!re) {
      const m = VERSION.exec(text ?? '');
      if (m) return m[0];
      continue;
    }
    const m = re.exec(text ?? '');
    if (m) return MIN_VERSION.test(m[1] ?? '') ? m[1] : null;
  }
  return null;
}

// One tool: { name, command, status, found, minVersion, install? }.
export function probeTool(tool, { env = process.env, timeoutMs = TIMEOUT_MS, cwd } = {}) {
  // The loader refuses a bad name; this guards a caller that skipped it.
  if (!COMMAND.test(tool.command)) throw new Error(`${tool.name}: command must be a bare program name`);
  const row = { name: tool.name, command: tool.command, minVersion: tool.minVersion, ...(tool.install ? { install: tool.install } : {}) };
  // SIGKILL: a tool that ignores SIGTERM must not outlive the limit. detached: a
  // new session with no controlling terminal, so nothing can prompt on it (sudo -v).
  const r = spawnSync(tool.command, tool.args ?? [], { cwd, env, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', detached: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 });
  if (r.error?.code === 'ENOENT' || r.error?.code === 'EACCES') return { ...row, status: 'missing', found: null };
  if (r.error?.code === 'ETIMEDOUT' || (r.signal && r.status === null)) return { ...row, status: 'timeout', found: null };
  if (r.error) return { ...row, status: 'unreadable', found: null, detail: r.error.message };
  const found = readVersion(r.stdout, r.stderr, tool.versionPattern);
  if (!found) return { ...row, status: 'unreadable', found: null };
  return { ...row, status: compareVersions(found, tool.minVersion) >= 0 ? 'ok' : 'outdated', found };
}

// Every prerequisite: a tool row, or an anyOf row that is ok when one member is.
// The tools run from an empty scratch folder, so none acts on the project.
export function checkPrerequisites(prerequisites, options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), `${NAME}-check-`));
  try {
    return prerequisites.map((p) => {
      if (!p.anyOf) return probeTool(p, { ...options, cwd });
      const members = p.anyOf.map((m) => probeTool(m, { ...options, cwd }));
      return { name: p.name, status: members.some((m) => m.status === 'ok') ? 'ok' : 'failed', members };
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function checkPack(file, options) {
  const pack = loadManifest(file);
  const rows = checkPrerequisites(pack.prerequisites ?? [], options);
  return { pack: pack.name ?? null, ok: rows.every((r) => r.status === 'ok'), rows };
}

const WHY = {
  missing: () => 'not found on PATH',
  outdated: (r) => `found ${r.found}, needs ${r.minVersion} or later`,
  timeout: () => 'did not answer within the time limit',
  unreadable: () => 'printed no version number',
};

const nextStep = (r) => (r.install ? `install: ${r.install}` : `install ${r.name} ${r.minVersion} or later`);

function todoLine(r) {
  return `${r.name} (${r.command}): ${WHY[r.status](r)}; ${r.status === 'timeout' || r.status === 'unreadable' ? `check that \`${r.command}\` runs, or ` : ''}${nextStep(r)}`;
}

// The to-do list: only what needs doing, each line with the next action.
export function todoList(result) {
  const failing = result.rows.filter((r) => r.status !== 'ok');
  if (failing.length === 0) return [`All ${result.rows.length} tools are ready.`];
  const lines = [`${failing.length} of ${result.rows.length} tools need attention${result.pack ? ` for ${result.pack}` : ''}:`];
  for (const r of failing) {
    if (r.members) {
      lines.push(`- ${r.name}: needs one of these, none is ready:`);
      for (const m of r.members) lines.push(`    - ${todoLine(m)}`);
    } else {
      lines.push(`- ${todoLine(r)}`);
    }
  }
  return lines;
}
