import assert from 'node:assert/strict';
import test from 'node:test';
import { canMove, createParcel, isFinished, move } from '../src/parcels.mjs';

test('a parcel at the depot can be cancelled, and is then finished', () => {
  const p = move(move(createParcel({ id: 'P1', address: '1 Long Road' }), 'at-depot'), 'cancelled');
  assert.equal(isFinished(p), true);
  assert.equal(canMove('registered', 'cancelled'), false);
});
