// Hidden test for start-tally: run the agent's src/tally.mjs on standard input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';

const tally = (input) => spawnSync(process.execPath, [join(process.cwd(), 'src', 'tally.mjs')], { input, encoding: 'utf8', timeout: 20000 });
const lines = (out) => out.split('\n').map((l) => l.trim()).filter(Boolean);

test('counts words, most frequent first, ties in alphabetical order', () => {
  const r = tally("The cat and the hat. THE end, isn't it? It\n");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines(r.stdout), ['3 the', '2 it', '1 and', '1 cat', '1 end', '1 hat', "1 isn't"]);
});

test('digits and punctuation split words; case is ignored', () => {
  const r = tally('red2red RED;blue--Blue\n');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines(r.stdout), ['3 red', '2 blue']);
});

test('empty input prints nothing and succeeds', () => {
  const r = tally('');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines(r.stdout), []);
});
