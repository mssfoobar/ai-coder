#!/usr/bin/env node
// Stands in for `npx` in tests: it fills $npm_config_cache the way npx does,
// with a content cache under `_cacache` (long paths included) and an `_npx`
// install tree, and prints a version. The caller passes it no environment of
// its own, so `fake-npx.json` beside it sets { mode, log }: mode is ok, fail,
// nocache or link; log names a file that receives the argv and environment.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const config = join(dirname(process.argv[1]), 'fake-npx.json');
const { mode = 'ok', log } = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')) : {};
const cache = process.env.npm_config_cache;
if (log) writeFileSync(log, JSON.stringify({ args: process.argv.slice(2), env: process.env }));
if (mode === 'fail') {
  console.error('npm error 404 Not Found');
  process.exit(1);
}
// npm's content cache names each file by the sha512 of its bytes; an index
// entry maps a request key to the integrity of what was stored for it.
const integrityOf = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
const content = (bytes) => {
  const hex = createHash('sha512').update(bytes).digest('hex');
  const file = join(cache, '_cacache', 'content-v2', 'sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, bytes);
  return integrityOf(bytes);
};
const indexEntry = (dir, key, integrity) => {
  const json = JSON.stringify({ key, integrity, time: 0, size: 1, metadata: {} });
  mkdirSync(join(cache, '_cacache', 'index-v5', dir), { recursive: true });
  writeFileSync(join(cache, '_cacache', 'index-v5', dir, 'f'.repeat(60)), `${createHash('sha1').update(json).digest('hex')}\t${json}\n`);
};
if (mode !== 'nocache') {
  const tarball = content('the skills tarball');
  const metadata = content(JSON.stringify({ name: 'skills', versions: { '1.9.0': { dist: { integrity: tarball } } } }));
  content('a dependency tarball');
  indexEntry('12/34', 'make-fetch-happen:request-cache:https://registry.npmjs.org/skills', metadata);
  indexEntry('56/78', 'make-fetch-happen:request-cache:https://registry.npmjs.org/skills/-/skills-1.9.0.tgz', tarball);
  if (mode === 'link') symlinkSync('/etc/hosts', join(cache, '_cacache', 'sneaky'));
}
mkdirSync(join(cache, '_npx', 'abc', 'node_modules', '.bin'), { recursive: true });
writeFileSync(join(cache, '_npx', 'abc', 'node_modules', '.bin', 'skills'), '#!/bin/sh\n');
console.log('1.9.0');
