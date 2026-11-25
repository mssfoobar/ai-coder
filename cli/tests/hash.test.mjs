// The skill hash: the open `skills` CLI's `computedHash` (README of skills 1.9.0,
// "Lock File Content Hash"), so a project's lock can be compared with the manifest.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { skillFiles, skillHash } from '../lib/hash.mjs';
import { scratch } from './fixtures/scratch.mjs';

function folder(t, files) {
  const dir = scratch(t, 'hash-');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

test('published vector: no files', (t) => {
  assert.equal(skillHash(folder(t, {})), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('published vector: one SKILL.md', (t) => {
  assert.equal(skillHash(folder(t, { 'SKILL.md': '# hi\n' })), '93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55');
});

test('published vector: SKILL.md and docs/b.md', (t) => {
  const dir = folder(t, { 'SKILL.md': 'a\n', 'docs/b.md': 'b\n' });
  assert.equal(skillHash(dir), 'b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24');
});

test('CRLF in a text file hashes as LF', (t) => {
  const crlf = folder(t, { 'SKILL.md': 'a\r\nb\r\n' });
  const lf = folder(t, { 'SKILL.md': 'a\nb\n' });
  assert.equal(skillHash(crlf), skillHash(lf));
});

test('a binary file (holds a NUL byte) keeps its CRLF', (t) => {
  const bin = folder(t, { 'x.bin': Buffer.from([0, 13, 10]) });
  const lf = folder(t, { 'x.bin': Buffer.from([0, 10]) });
  assert.notEqual(skillHash(bin), skillHash(lf));
  const [file] = skillFiles(bin);
  assert.deepEqual([...file.content], [0, 13, 10]);
});

test('files sort by UTF-8 bytes, not by locale', (t) => {
  // A locale compare puts "a.md" before "B.md"; byte order puts "B" (0x42) first.
  // "é" (0xC3 0xA9) sorts after "z" by bytes.
  const dir = folder(t, { 'a.md': '1', 'B.md': '2', 'z.md': '3', 'é.md': '4' });
  assert.deepEqual(skillFiles(dir).map((f) => f.path), ['B.md', 'a.md', 'z.md', 'é.md']);
});

test('metadata.json, .git, __pycache__ and __pypackages__ are left out', (t) => {
  const plain = folder(t, { 'SKILL.md': 'a\n' });
  const noisy = folder(t, {
    'SKILL.md': 'a\n',
    'metadata.json': '{}',
    'sub/metadata.json': '{}',
    '.git/HEAD': 'ref',
    '__pycache__/x.pyc': 'x',
    'scripts/__pycache__/y.pyc': 'y',
    '__pypackages__/z': 'z',
  });
  assert.equal(skillHash(noisy), skillHash(plain));
});

test('a directory named metadata.json is left out; a file named .git is kept', (t) => {
  // Neither is in the README; both follow skills 1.9.0's code.
  const dir = folder(t, { 'SKILL.md': 'a\n', 'metadata.json/x.md': 'x', '.git': 'gitdir: ../x\n' });
  assert.deepEqual(skillFiles(dir).map((f) => f.path), ['.git', 'SKILL.md']);
});

test('a backslash in a file name hashes as "/", as skills 1.9.0 does', (t) => {
  const dir = folder(t, { 'a\\b.md': 'x' });
  assert.deepEqual(skillFiles(dir).map((f) => f.path), ['a/b.md']);
  assert.equal(skillHash(dir), skillHash(folder(t, { 'a/b.md': 'x' })));
});

test('a symlink inside the folder counts as its target', (t) => {
  const dir = folder(t, { 'SKILL.md': 'a\n', 'docs/b.md': 'b\n' });
  symlinkSync('docs/b.md', join(dir, 'c.md'));
  symlinkSync('docs', join(dir, 'more'));
  const copy = folder(t, { 'SKILL.md': 'a\n', 'docs/b.md': 'b\n', 'c.md': 'b\n', 'more/b.md': 'b\n' });
  assert.equal(skillHash(dir), skillHash(copy));
});

test('a symlink that points outside, is broken or loops is left out', (t) => {
  const outside = folder(t, { 'secret.txt': 'x' });
  const dir = folder(t, { 'SKILL.md': 'a\n' });
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'leak.txt'));
  symlinkSync(outside, join(dir, 'leakdir'));
  symlinkSync('nowhere', join(dir, 'broken'));
  symlinkSync('loop2', join(dir, 'loop1'));
  symlinkSync('loop1', join(dir, 'loop2'));
  symlinkSync('.', join(dir, 'self'));
  assert.equal(skillHash(dir), skillHash(folder(t, { 'SKILL.md': 'a\n' })));
});
