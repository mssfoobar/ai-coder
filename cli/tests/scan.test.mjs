// The scanner adapter, against a fake SkillSpector. The real one runs in the
// recorded run and in the end-to-end job.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCANNER, scanSkill, scannerEnv } from '../lib/scan.mjs';
import { scratch, skillMd, writeFiles } from './fixtures/scratch.mjs';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-scanner.mjs');

function setup(t, mode, extraEnv = {}) {
  const dir = scratch(t);
  const skill = join(dir, 'skill');
  writeFiles(skill, { 'SKILL.md': skillMd('one') });
  const log = join(dir, 'log.jsonl');
  const env = { ...process.env, FAKE_SCANNER_MODE: mode, FAKE_SCANNER_LOG: log, ...extraEnv };
  const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { skill, work: dir, env, calls };
}

test('a clean skill passes, with the tool, its version and the report', (t) => {
  const s = setup(t, 'clean');
  const r = scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work });
  assert.deepEqual([r.tool, r.version, r.result], ['skillspector', '2.13.7', 'pass']);
  assert.equal(r.report.risk_assessment.score, 0);
});

test('a finding stops it', (t) => {
  const s = setup(t, 'finding');
  assert.throws(() => scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work }), /failed the scan: score 75/);
});

test('a crash stops it', (t) => {
  const s = setup(t, 'crash');
  assert.throws(() => scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work }), /scanner crashed \(exit 2\)/);
});

test('a clean exit with no report stops it', (t) => {
  const s = setup(t, 'noreport');
  assert.throws(() => scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work }), /no readable report/);
});

test('a scanner that is not installed stops it, saying how to install the pinned version', (t) => {
  const s = setup(t, 'clean');
  assert.throws(
    () => scanSkill(s.skill, { command: join(s.work, 'no-such-scanner'), env: s.env, workDir: s.work }),
    (e) => e.message.includes('not installed') && e.message.includes(`skillspector==${SCANNER.version}`),
  );
});

test('another version of the scanner stops it', (t) => {
  const s = setup(t, 'clean', { FAKE_SCANNER_VERSION: '2.13.6' });
  assert.throws(() => scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work }), /2\.13\.6.*needs 2\.13\.7/);
});

test('the command line is static analysis only: --no-llm and no flag that adds an AI pass or network', (t) => {
  const s = setup(t, 'clean');
  scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work });
  const [, scan] = s.calls();
  assert.equal(scan.args[0], 'scan');
  assert.equal(scan.args[1], s.skill);
  assert.ok(scan.args.includes('--no-llm'));
  for (const risky of ['--transitive', '--inspect-dependencies', '--use-shipped-baseline', '--mcp-registry']) {
    assert.ok(!scan.args.includes(risky), risky);
  }
});

test('model-provider and other credentials in the parent environment are absent from the scanner\'s', (t) => {
  const keys = {
    ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'u',
    GEMINI_API_KEY: 'k', GOOGLE_API_KEY: 'k', AZURE_OPENAI_API_KEY: 'k', AZURE_OPENAI_ENDPOINT: 'u',
    NVIDIA_INFERENCE_KEY: 'k', MINIMAX_API_KEY: 'k', SKILLSPECTOR_PROVIDER: 'anthropic',
    SKILLSPECTOR_COMPAT_API_KEY: 'k', AWS_PROFILE: 'p', AWS_SECRET_ACCESS_KEY: 's',
    GOOGLE_APPLICATION_CREDENTIALS: '/x', GITHUB_TOKEN: 't', SOME_VENDOR_API_KEY: 'k',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: 'AUTHORIZATION: basic x',
    GIT_CONFIG_PARAMETERS: "'a.b'='c'", SSH_AUTH_SOCK: '/agent', DB_PASSWORD: 'p', CLIENT_SECRET: 's',
  };
  const s = setup(t, 'clean', keys);
  scanSkill(s.skill, { command: FAKE, env: s.env, workDir: s.work });
  for (const call of s.calls()) {
    for (const key of Object.keys(keys)) assert.equal(call.env[key], undefined, key);
    assert.equal(call.env.FAKE_SCANNER_MODE, 'clean');
  }
  assert.equal(scannerEnv({ PATH: '/bin', HOME: '/h' }).PATH, '/bin');
});
