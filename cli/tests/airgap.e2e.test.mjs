// The simulated air-gapped site, end to end. Off by default: it needs the network,
// the real scanner and access to the private source, and takes minutes. Run it
// with AIKIT_E2E=1 node --test cli/tests/airgap.e2e.test.mjs
//
// The connected phase builds the real bundle; the site phase runs in a child
// process with no network: under sandbox-exec on macOS, or `unshare -rn` on
// Linux where that is allowed. CI runs the two phases as separate jobs, the
// site one in a network namespace (.github/workflows/ci.yml).
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E = join(dirname(fileURLToPath(import.meta.url)), 'e2e');
const DENY_NETWORK = '(version 1)(allow default)(deny network*)';

// The command prefix that cuts the site phase off the network, or null.
function isolation() {
  if (process.platform === 'darwin' && spawnSync('sandbox-exec', ['-p', DENY_NETWORK, 'true']).status === 0) {
    return ['sandbox-exec', '-p', DENY_NETWORK];
  }
  if (process.platform === 'linux' && spawnSync('unshare', ['-rn', 'true']).status === 0) return ['unshare', '-rn'];
  return null;
}

test('a bundle and the tool file cross the gap and every skill installs with hashes equal to the manifest\'s', { skip: process.env.AIKIT_E2E !== '1' && 'set AIKIT_E2E=1 to run', timeout: 30 * 60 * 1000 }, (t) => {
  const dir = process.env.AIKIT_E2E_DIR || mkdtempSync(join(tmpdir(), 'aikit-e2e-'));
  if (!process.env.AIKIT_E2E_DIR) t.after(() => rmSync(dir, { recursive: true, force: true }));

  const connected = spawnSync(process.execPath, [join(E2E, 'connected.mjs'), dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  t.diagnostic(connected.stdout);
  assert.equal(connected.status, 0, connected.stderr);

  const wrap = isolation();
  assert.ok(wrap || process.env.AIKIT_E2E_ALLOW_NO_ISOLATION === '1', 'no way to cut the site phase off the network on this machine');
  const command = [...(wrap ?? []), process.execPath, join(E2E, 'site.mjs'), dir];
  const site = spawnSync(command[0], command.slice(1), {
    encoding: 'utf8', env: { ...process.env, AIKIT_E2E_REQUIRE_ISOLATION: wrap ? '1' : '0' },
  });
  t.diagnostic(site.stdout);
  const report = JSON.parse(readFileSync(join(dir, 'site.json'), 'utf8'));
  assert.equal(site.status, 0, `${site.stderr}\n${JSON.stringify(report.steps.at(-1))}`);
  const probe = report.steps.find((s) => s.name === 'isolation probe');
  if (wrap) assert.match(probe.github, /^failed/);
  for (const label of ['after add', 'after restore']) {
    const { rows } = report.steps.find((s) => s.name === `compare (${label})`);
    assert.equal(rows.length, 3);
    for (const r of rows) {
      assert.equal(r.lock, r.manifest, `${label}: ${r.name} lock`);
      assert.equal(r.disk, r.manifest, `${label}: ${r.name} on disk`);
    }
  }
});
