// S9: two packs' bundles cross the gap, import into one site and install into
// one project with no network, with lock hashes equal to the bundles'. Off by
// default, like airgap.e2e.test.mjs, whose isolation it shares:
//   AIKIT_E2E=1 node --test cli/tests/airgap-packs.e2e.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const E2E = join(import.meta.dirname, 'e2e');
const DENY_NETWORK = '(version 1)(allow default)(deny network*)';

function isolation() {
  if (process.platform === 'darwin' && spawnSync('sandbox-exec', ['-p', DENY_NETWORK, 'true']).status === 0) return ['sandbox-exec', '-p', DENY_NETWORK];
  if (process.platform === 'linux' && spawnSync('unshare', ['-rn', 'true']).status === 0) return ['unshare', '-rn'];
  return null;
}

function runSite(dir, wrap, extraEnv = {}) {
  const command = [...(wrap ?? []), process.execPath, join(E2E, 'site.mjs'), dir];
  const site = spawnSync(command[0], command.slice(1), { encoding: 'utf8', env: { ...process.env, AIKIT_E2E_REQUIRE_ISOLATION: wrap ? '1' : '0', ...extraEnv } });
  return { site, report: JSON.parse(readFileSync(join(dir, 'site.json'), 'utf8')) };
}

test('S9 two packs install at one site with no network, every lock hash equal to its bundle\'s', { skip: process.env.AIKIT_E2E !== '1' && 'set AIKIT_E2E=1 to run', timeout: 30 * 60 * 1000 }, (t) => {
  const dir = process.env.AIKIT_E2E_DIR || mkdtempSync(join(tmpdir(), 'aikit-e2e-packs-'));
  if (!process.env.AIKIT_E2E_DIR) t.after(() => rmSync(dir, { recursive: true, force: true }));
  const connected = spawnSync(process.execPath, [join(E2E, 'connected-packs.mjs'), dir], { encoding: 'utf8' });
  t.diagnostic(connected.stdout);
  assert.equal(connected.status, 0, connected.stderr);
  const wrap = isolation();
  assert.ok(wrap || process.env.AIKIT_E2E_ALLOW_NO_ISOLATION === '1', 'no way to cut the site phase off the network on this machine');

  const { site, report } = runSite(dir, wrap);
  t.diagnostic(site.stdout);
  assert.equal(site.status, 0, `${site.stderr}\n${JSON.stringify(report.steps.at(-1))}`);
  if (wrap) assert.match(report.steps.find((s) => s.name === 'isolation probe').github, /^failed/);
  assert.ok(report.steps.some((s) => s.name === 'aikit mirror import (platform)'));
  assert.ok(report.steps.some((s) => s.name === 'aikit mirror import (app)'));
  for (const label of ['after add', 'after restore']) {
    const { rows } = report.steps.find((s) => s.name === `compare (${label})`);
    // platform: base, tools; app: base, tools (used), app-skill.
    assert.deepEqual(rows.map((r) => r.name), ['base', 'tools', 'base', 'tools', 'app-skill']);
    for (const r of rows) {
      assert.equal(r.lock, r.manifest, `${label}: ${r.name} lock`);
      assert.equal(r.disk, r.manifest, `${label}: ${r.name} on disk`);
    }
  }

  // The break, kept as a case: without the platform pack's git setting, its
  // install has nowhere to go and fails.
  if (wrap) {
    const without = runSite(dir, wrap, { AIKIT_E2E_SKIP_SETTING: 'platform' });
    assert.equal(without.site.status, 1);
    const failed = without.report.steps.find((s) => s.name === 'FAILED');
    assert.match(failed.error, /install failed: .* add acme\/platform@v0\.1\.0 --skill base/);
  }
});
