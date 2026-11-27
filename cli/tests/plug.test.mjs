// The plug: `aikit <name>` runs `aikit-<name>` from PATH, git-style; and the
// shared helpers an extension reaches as `aikit` subcommands that print JSON.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratch, skillMd, writeFiles } from './fixtures/scratch.mjs';
import { skillHash } from '../lib/hash.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..');
const BIN = join(CLI, 'bin', 'aikit.mjs');
const STUB = join(HERE, 'fixtures', 'aikit-hello');

function pathWith(t, stubs) {
  const dir = scratch(t, 'path-');
  for (const [name, from] of Object.entries(stubs)) {
    copyFileSync(from, join(dir, name));
    chmodSync(join(dir, name), 0o755);
  }
  return `${dir}${delimiter}${process.env.PATH}`;
}

const run = (args, { bin = BIN, path, env = {}, input } = {}) => spawnSync(process.execPath, [bin, ...args], {
  encoding: 'utf8', input, env: { ...process.env, PATH: path ?? process.env.PATH, ...env },
});

test('found and run, with arguments intact, including spaces and unknown flags', (t) => {
  const r = run(['hello', 'two words', '--flag-the-host-does-not-know', '-x', ''], { path: pathWith(t, { 'aikit-hello': STUB }) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).args, ['two words', '--flag-the-host-does-not-know', '-x', '']);
});

test('standard input, output and error pass through; exit code 7 comes back as 7', (t) => {
  const r = run(['hello'], { path: pathWith(t, { 'aikit-hello': STUB }), input: 'from stdin', env: { HELLO_STDIN: '1', HELLO_EXIT: '7', HELLO_STDERR: 'to stderr' } });
  assert.equal(r.status, 7);
  assert.equal(JSON.parse(r.stdout).stdin, 'from stdin');
  assert.equal(r.stderr.trim(), 'to stderr');
});

test('the extension gets the host\'s version, and the host\'s `hash` subcommand, which it runs through AIKIT_BIN, returns the right hash', (t) => {
  const skill = scratch(t, 'skill-');
  writeFiles(skill, { 'SKILL.md': skillMd('one') });
  const r = run(['hello'], { path: pathWith(t, { 'aikit-hello': STUB }), env: { HELLO_HASH_DIR: skill } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.version, '0.0.0');
  assert.equal(out.hash, skillHash(skill));
});

test('no AIKIT_LIB route: an extension is handed the host\'s executable, not a module to import', (t) => {
  const dir = scratch(t, 'path-');
  const file = join(dir, 'aikit-env');
  writeFileSync(file, '#!/usr/bin/env node\nconsole.log(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("AIKIT_")))));\n');
  chmodSync(file, 0o755);
  const r = run(['env'], { path: `${dir}${delimiter}${process.env.PATH}` });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(env).sort(), ['AIKIT_BIN', 'AIKIT_VERSION']);
  assert.equal(env.AIKIT_BIN, BIN);
});

test('`aikit hash <dir>` prints one JSON object: the folder, its content hash and the count of hashed files', (t) => {
  const skill = scratch(t, 'skill-');
  writeFiles(skill, { 'SKILL.md': skillMd('one'), 'scripts/run.sh': 'echo hi\n', 'metadata.json': '{}' });
  const r = run(['hash', skill]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  assert.deepEqual(JSON.parse(r.stdout), { dir: skill, hash: skillHash(skill), files: 2 });
});

test('`aikit hash` refuses a missing folder or a file (exit 1) and a wrong call (exit 2), printing nothing on standard output', (t) => {
  const dir = scratch(t, 'skill-');
  writeFiles(dir, { 'SKILL.md': skillMd('one') });
  for (const target of [join(dir, 'nope'), join(dir, 'SKILL.md')]) {
    const r = run(['hash', target]);
    assert.equal(r.status, 1, target);
    assert.match(r.stderr, /is not a folder/);
    assert.equal(r.stdout, '');
  }
  for (const args of [['hash'], ['hash', dir, dir], ['hash', '--bogus', dir]]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Usage: aikit hash <skill folder>/);
    assert.equal(r.stdout, '');
  }
});

test('a built-in is not replaced by an extension of the same name', (t) => {
  const r = run(['skills', '--help'], { path: pathWith(t, { 'aikit-skills': STUB, 'aikit-mirror': STUB }) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /skills bundle/);
  assert.doesNotMatch(r.stdout, /"args"/);
});

test('refused without running anything: ../x, Bad_Name, an absolute path, an empty name', (t) => {
  const path = pathWith(t, { 'aikit-hello': STUB });
  for (const name of ['../x', 'Bad_Name', '/bin/sh', 'a/b', '', 'hello.js']) {
    const r = run([name], { path });
    assert.notEqual(r.status, 0, name);
    assert.match(r.stderr, /not a valid command name/, name);
    assert.equal(r.stdout, '', name);
  }
});

test('not found: a non-zero exit and one line naming aikit-<name>', (t) => {
  const r = run(['nope'], { path: pathWith(t, {}) });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'aikit: aikit-nope is not installed (no executable of that name on PATH)\n');
});

test('a non-executable file of that name is not run', (t) => {
  const dir = scratch(t, 'path-');
  writeFileSync(join(dir, 'aikit-hello'), readFileSync(STUB));
  chmodSync(join(dir, 'aikit-hello'), 0o644);
  const r = run(['hello'], { path: `${dir}${delimiter}${process.env.PATH}` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /aikit-hello is not installed/);
});

test('--help lists the built-ins and the extensions it found', (t) => {
  const r = run(['--help'], { path: pathWith(t, { 'aikit-hello': STUB, 'aikit-Bad_Name': STUB }) });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skills bundle/);
  assert.match(r.stdout, /mirror import/);
  assert.match(r.stdout, /tool pack/);
  assert.match(r.stdout, /tool import/);
  assert.match(r.stdout, /^ {2}aikit hash <skill folder> \[--files\]$/m);
  assert.match(r.stdout, /Extensions found on PATH:\n {2}hello\n/);
  assert.doesNotMatch(r.stdout, /Bad_Name/);
});

test('renaming the one constant renames the program, the extension prefix and the variables', (t) => {
  const copy = join(scratch(t, 'rename-'), 'cli');
  cpSync(CLI, copy, { recursive: true, filter: (src) => !src.includes(`${join(CLI, 'tests')}`) });
  const nameFile = join(copy, 'lib', 'name.mjs');
  writeFileSync(nameFile, readFileSync(nameFile, 'utf8').replace("NAME = 'aikit'", "NAME = 'kitx'"));
  const skill = scratch(t, 'skill-');
  writeFiles(skill, { 'SKILL.md': skillMd('one') });
  const path = pathWith(t, { 'kitx-hello': STUB, 'aikit-other': STUB });
  const bin = join(copy, 'bin', 'aikit.mjs');
  const help = run(['--help'], { bin, path });
  assert.match(help.stdout, /^Usage: kitx /m);
  assert.match(help.stdout, /Extensions found on PATH:\n {2}hello\n/);
  const r = run(['hello', 'x'], { bin, path, env: { HELLO_HASH_DIR: skill } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { args: ['x'], version: '0.0.0', hash: skillHash(skill), stdin: null });
  assert.equal(run(['other'], { bin, path }).stderr, 'kitx: kitx-other is not installed (no executable of that name on PATH)\n');
});

test('the name appears in no source file but lib/name.mjs', () => {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory() && e.name !== 'tests') walk(p);
      else if (e.isFile() && e.name.endsWith('.mjs')) files.push(p);
    }
  };
  walk(CLI);
  const offenders = files
    .filter((f) => relative(CLI, f) !== join('lib', 'name.mjs'))
    .filter((f) => /\baikit\b|aikit-|AIKIT_/i.test(readFileSync(f, 'utf8').replace(/^\/\/.*$/gm, '')));
  assert.deepEqual(offenders.map((f) => relative(CLI, f)), []);
});
