import assert from 'node:assert/strict';
import test from 'node:test';
import { canMove, createParcel, isFinished, move } from '../src/parcels.mjs';

test('a new parcel is registered', () => {
  const p = createParcel({ id: 'P1', address: '1 Long Road' });
  assert.equal(p.status, 'registered');
  assert.deepEqual(p.events, [{ type: 'registered' }]);
});

test('a parcel needs an id and an address', () => {
  assert.throws(() => createParcel({ address: '1 Long Road' }), /id/);
  assert.throws(() => createParcel({ id: 'P1' }), /address/);
});

test('a parcel goes from depot to door', () => {
  let p = createParcel({ id: 'P1', address: '1 Long Road' });
  for (const s of ['at-depot', 'out-for-delivery', 'delivered']) p = move(p, s);
  assert.equal(p.status, 'delivered');
  assert.equal(isFinished(p), true);
  assert.equal(p.events.length, 4);
});

test('a parcel cannot skip the depot', () => {
  assert.equal(canMove('registered', 'delivered'), false);
  const p = createParcel({ id: 'P1', address: '1 Long Road' });
  assert.throws(() => move(p, 'delivered'), /cannot go/);
});

test('a failed delivery goes back to the depot', () => {
  let p = createParcel({ id: 'P1', address: '1 Long Road' });
  p = move(move(p, 'at-depot'), 'out-for-delivery');
  p = move(p, 'at-depot');
  assert.equal(p.status, 'at-depot');
  assert.equal(isFinished(p), false);
});
