// S5-S7: `aikit check` runs the root pack's tool list, safely, and says what to do.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPack, checkPrerequisites, compareVersions, readVersion, TIMEOUT_MS, todoList } from '../lib/check.mjs';
import { json, packRepos } from './fixtures/registry.mjs';
import { scratch } from './fixtures/scratch.mjs';

const BIN = join(import.meta.dirname, '..', 'bin', 'aikit.mjs');

// Fake tools: /bin/sh scripts in a scratch folder that is the whole PATH.
function tools(t, scripts) {
  const dir = scratch(t, 'path-');
  for (const [name, body] of Object.entries(scripts)) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return { dir, env: { PATH: dir } };
}
const tool = (name, minVersion, more = {}) => ({ name, command: name, args: ['--version'], minVersion, ...more });
const pack = (prerequisites) => ({ version: 1, name: 'demo', registry: 'https://github.com/acme/demo.git', skills: [{ name: 's', kind: 'own', path: 's', licence: 'MIT' }], prerequisites });
function packFile(t, prerequisites) {
  const file = join(scratch(t, 'pack-'), 'pack.json');
  writeFileSync(file, json(pack(prerequisites)));
  return file;
}
const statuses = (rows) => Object.fromEntries(rows.map((r) => [r.name, r.status]));

// S6
test('S6 each status: ok, outdated, missing, timeout, unreadable', (t) => {
  const p = tools(t, {
    good: 'echo "good version 1.2.3"',
    older: 'echo "older 1.2.2"',
    slow: 'exec /bin/sleep 30',
    quiet: 'echo "no version here"',
  });
  const rows = checkPrerequisites([tool('good', '1.2.3'), tool('older', '1.2.3'), tool('absent', '1.0'), tool('quiet', '1.0')], { env: p.env });
  assert.deepEqual(statuses(rows), { good: 'ok', older: 'outdated', absent: 'missing', quiet: 'unreadable' });
  // A short limit keeps the test quick; the command's own limit is 5 seconds.
  assert.equal(checkPrerequisites([tool('slow', '1.0')], { env: p.env, timeoutMs: 1500 })[0].status, 'timeout');
  assert.equal(rows[1].found, '1.2.2');
});

test('S6 a tool that ignores SIGTERM still ends at the limit, which is 5 seconds', (t) => {
  assert.equal(TIMEOUT_MS, 5000);
  const p = tools(t, { stubborn: 'trap "" TERM\n/bin/sleep 20' });
  const started = Date.now();
  assert.equal(checkPrerequisites([tool('stubborn', '1.0')], { env: p.env, timeoutMs: 1500 })[0].status, 'timeout');
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`);
});

test('S6 boundaries: equal passes, one patch below fails, 1.10.0 beats 1.9.0, a missing patch is 0', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.ok(compareVersions('1.2.2', '1.2.3') < 0);
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.ok(compareVersions('2.0', '1.99.99') > 0);
  assert.equal(compareVersions('3.81', '3.81.0'), 0);
});

test('S6 1.10.0 beats 1.9.0 when a tool reports it', (t) => {
  const p = tools(t, { ten: 'echo "ten 1.10.0"' });
  assert.equal(checkPrerequisites([tool('ten', '1.9.0')], { env: p.env })[0].status, 'ok');
});

test('S6 the version is the first N.N or N.N.N, standard output before standard error', (t) => {
  assert.equal(readVersion('go version go1.26.11 darwin/arm64', ''), '1.26.11');
  assert.equal(readVersion('GNU Make 3.81\nCopyright', ''), '3.81');
  assert.equal(readVersion('', 'Python 3.12.1'), '3.12.1');
  assert.equal(readVersion('tool 2.0.0', 'warning 9.9.9'), '2.0.0');
  assert.equal(readVersion('no number', 'none'), null);
  const p = tools(t, { errv: 'echo "v2.1" >&2' });
  assert.deepEqual(statuses(checkPrerequisites([tool('errv', '2.0')], { env: p.env })), { errv: 'ok' });
});

test('a version pattern reads the tool\'s own version where the first number is another program\'s', (t) => {
  const out = 'Go: go1.24.3\nScanner: govulncheck@v1.10.0\nDB: https://vuln.go.dev';
  assert.equal(readVersion(out, ''), '1.24.3');
  assert.equal(readVersion(out, '', 'govulncheck@v(\\d+\\.\\d+\\.\\d+)'), '1.10.0');
  assert.equal(readVersion('', out, 'govulncheck@v(\\d+\\.\\d+\\.\\d+)'), '1.10.0');
  assert.equal(readVersion('Version: dev', '', 'Version: (\\S+)'), null);
  const p = tools(t, { govulncheck: `printf '%s\\n' 'Go: go1.24.3' 'Scanner: govulncheck@v1.10.0'` });
  const rows = checkPrerequisites([tool('govulncheck', '1.11.0', { versionPattern: 'govulncheck@v(\\d+\\.\\d+\\.\\d+)' }), { ...tool('govulncheck', '1.11.0'), name: 'no pattern' }], { env: p.env });
  assert.deepEqual(rows.map((r) => [r.status, r.found]), [['outdated', '1.10.0'], ['ok', '1.24.3']]);
});

test('a version pattern reads standard output first, and standard error only when output has no match', () => {
  assert.equal(readVersion('tool v2.0', 'tool v3.1.0', 'tool v(\\d+\\.\\d+(?:\\.\\d+)?)'), '2.0');
  assert.equal(readVersion('nothing', 'tool v3.1.0', 'tool v(\\d+\\.\\d+\\.\\d+)'), '3.1.0');
});

test('a version pattern that matches nothing reads as unreadable, not as the first number', (t) => {
  const p = tools(t, { gosec: `printf '%s\\n' 'Version: dev' 'Go 1.26.0'` });
  assert.equal(checkPrerequisites([tool('gosec', '2.30.0', { versionPattern: 'Version: (\\d+\\.\\d+\\.\\d+)' })], { env: p.env })[0].status, 'unreadable');
});

test('S6 anyOf passes when one member is ok; with none ok it fails and lists every member', (t) => {
  const p = tools(t, { good: 'echo 3.12.0', older: 'echo 3.9.0' });
  const passing = checkPrerequisites([{ name: 'Python', anyOf: [tool('absent', '3.10'), tool('good', '3.10')] }], { env: p.env });
  assert.equal(passing[0].status, 'ok');
  const failing = checkPrerequisites([{ name: 'Python', anyOf: [tool('absent', '3.10'), tool('older', '3.10')] }], { env: p.env });
  assert.equal(failing[0].status, 'failed');
  const todo = todoList({ pack: 'demo', rows: failing }).join('\n');
  assert.match(todo, /Python: needs one of these, none is ready/);
  assert.match(todo, /absent \(absent\): not found on PATH/);
  assert.match(todo, /older \(older\): found 3\.9\.0, needs 3\.10 or later/);
});

// S7
const cli = (args, env) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });

test('S7 exit 0 when every tool is ready, 1 otherwise; plain output lists only what needs doing', (t) => {
  const p = tools(t, { good: 'echo 1.2.3', older: 'echo 1.0.0' });
  const ok = cli(['check', '--pack', packFile(t, [tool('good', '1.2')])], p.env);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /All 1 tools are ready/);
  const bad = cli(['check', '--pack', packFile(t, [tool('good', '1.2'), tool('older', '1.2', { install: 'get older 1.2' })])], p.env);
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stdout, /good/);
  assert.match(bad.stdout, /older \(older\): found 1\.0\.0, needs 1\.2 or later; install: get older 1\.2/);
});

test('S7 --json prints every row', (t) => {
  const p = tools(t, { good: 'echo 1.2.3' });
  const r = cli(['check', '--pack', packFile(t, [tool('good', '1.2'), tool('absent', '1.0')]), '--json'], p.env);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.pack, 'demo');
  assert.equal(out.ok, false);
  assert.deepEqual(out.rows.map((row) => [row.name, row.status, row.found, row.minVersion]), [['good', 'ok', '1.2.3', '1.2'], ['absent', 'missing', null, '1.0']]);
});

for (const [what, command] of [['a slash', '/bin/sh'], ['a space', 'good x'], ['a semicolon', 'good;mark']]) {
  test(`S7 refused before anything runs: a command holding ${what}`, (t) => {
    const marker = join(scratch(t, 'mark-'), 'ran');
    const p = tools(t, { mark: `: > ${marker}\necho 1.0.0`, good: 'echo 1.0.0' });
    const r = cli(['check', '--pack', packFile(t, [tool('mark', '1.0'), { name: 'bad', command, args: ['--version'], minVersion: '1.0' }])], p.env);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /command must be a bare program name/);
    assert.ok(!existsSync(marker), 'a tool ran before the pack was refused');
  });
}

test('S7 a pack cannot give a tool code to run: refused before anything runs', (t) => {
  const marker = join(scratch(t, 'mark-'), 'ran');
  const p = tools(t, { mark: `: > ${marker}\necho 1.0.0`, sh2: 'echo 1.0.0' });
  const r = cli(['check', '--pack', packFile(t, [tool('mark', '1.0'), { name: 'shell', command: 'sh2', args: ['-c', `: > ${marker}`], minVersion: '1.0' }])], p.env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /args must be exactly one of/);
  assert.ok(!existsSync(marker));
});

test('S7 a tool runs from an empty folder, not the project', (t) => {
  const log = join(scratch(t, 'log-'), 'cwd');
  const p = tools(t, { where: `pwd > ${log}\nls -A >> ${log}\necho 1.0.0` });
  checkPrerequisites([tool('where', '1.0')], { env: p.env });
  const [dir, ...listing] = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  assert.notEqual(dir, process.cwd());
  assert.deepEqual(listing, []);
});

// The loader allows only one version argument; this proves, below the loader,
// that no shell ever reads an argument.
test('S7 an argument holding ";" reaches the tool as one literal argument', (t) => {
  const dir = scratch(t, 'log-');
  const log = join(dir, 'args');
  const marker = join(dir, 'injected');
  const p = tools(t, { echoargs: `for a in "$@"; do printf '%s\\n' "$a" >> ${log}; done\necho 1.0.0` });
  const args = [`x; : > ${marker}`, '$(id)', '*'];
  const rows = checkPrerequisites([{ name: 'echoargs', command: 'echoargs', args, minVersion: '1.0' }], { env: p.env });
  assert.equal(rows[0].status, 'ok');
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean), args);
  assert.ok(!existsSync(marker));
});

test('S7 the install text is printed and nothing runs it', (t) => {
  const marker = join(scratch(t, 'mark-'), 'installed');
  const p = tools(t, {});
  const r = cli(['check', '--pack', packFile(t, [tool('absent', '1.0', { install: `: > ${marker}` })])], p.env);
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes(`install: : > ${marker}`));
  assert.ok(!existsSync(marker));
});

// S5
test('S5 check runs the root pack\'s tools only: a used pack\'s marker-writing tool never runs', { timeout: 60_000 }, (t) => {
  const marker = join(scratch(t, 'mark-'), 'ran');
  const fx = packRepos(t);
  // The platform pack's tool list names platform-tool, which writes the marker.
  const p = tools(t, { 'platform-tool': `: > ${marker}\necho 9.9.9`, 'app-tool': 'echo 2.0' });
  const r = checkPack(fx.appFile, { env: p.env });
  assert.deepEqual(r.rows.map((row) => [row.name, row.status]), [['App tool', 'ok']]);
  assert.ok(!existsSync(marker), 'a used pack\'s tool ran');
});
