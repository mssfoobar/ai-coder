import assert from 'node:assert/strict';
import test from 'node:test';
import { canMove } from '../src/parcels.mjs';

test('a returned parcel can go back to the depot only', () => {
  assert.equal(canMove('returned', 'at-depot'), true);
  assert.equal(canMove('returned', 'delivered'), false);
});
