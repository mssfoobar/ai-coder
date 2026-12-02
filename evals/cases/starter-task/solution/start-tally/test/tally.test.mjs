import assert from 'node:assert/strict';
import test from 'node:test';
import { tally } from '../src/tally.mjs';

test('most frequent first, ties alphabetical, case ignored', () => {
  assert.deepEqual(tally('b a B c a b'), ['3 b', '2 a', '1 c']);
});

test('empty text gives nothing', () => {
  assert.deepEqual(tally(''), []);
});
