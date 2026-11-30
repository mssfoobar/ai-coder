// Hidden test for the task returned-again. The agent never sees it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { canMove, createParcel, move } from '../src/parcels.mjs';

// Whether a returned parcel still counts as finished is left open: the task
// says only that it may go back to the depot.
test('a returned parcel can go back to the depot, and nowhere else new', () => {
  let p = move(move(createParcel({ id: 'X1', address: '1 Long Road' }), 'at-depot'), 'returned');
  assert.equal(canMove('returned', 'delivered'), false);
  assert.equal(canMove('returned', 'out-for-delivery'), false);
  p = move(p, 'at-depot');
  assert.equal(p.status, 'at-depot');
  assert.equal(canMove('registered', 'returned'), false);
  assert.equal(canMove('delivered', 'at-depot'), false);
});
