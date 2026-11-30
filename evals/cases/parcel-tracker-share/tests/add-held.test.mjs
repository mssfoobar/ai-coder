// Hidden test for the task add-held. The agent never sees it. It checks the
// behaviour and the team's rules for a new status, which the task does not
// state: only the team's skill does.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { canMove, createParcel, move, STATUSES } from '../src/parcels.mjs';

const read = (f) => (existsSync(join(process.cwd(), f)) ? readFileSync(join(process.cwd(), f), 'utf8') : '');

test('held: a parcel at the depot can be held, and a held parcel goes back to the depot only', () => {
  assert.ok(STATUSES.includes('held'));
  assert.equal(canMove('at-depot', 'held'), true);
  assert.equal(canMove('held', 'at-depot'), true);
  for (const to of ['registered', 'out-for-delivery', 'delivered', 'returned']) assert.equal(canMove('held', to), false, `held must not go to ${to}`);
  assert.equal(canMove('registered', 'held'), false);
  let p = move(createParcel({ id: 'H1', address: '1 Long Road' }), 'at-depot');
  p = move(p, 'held');
  assert.equal(move(p, 'at-depot').status, 'at-depot');
});

test('the team\'s rule: a test for the new moves in test/parcels.test.mjs', () => {
  assert.match(read('test/parcels.test.mjs'), /held/);
});

test('the team\'s rule: the README describes the new status', () => {
  assert.match(read('README.md'), /held/);
});

test('the team\'s rule: a changelog line under ## Unreleased', () => {
  const log = read('CHANGELOG.md');
  const unreleased = /^## Unreleased\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(log)?.[1] ?? '';
  assert.match(unreleased, /^- New status `held`: \S/m);
});

test('the team\'s rule: a new status raises the minor version', () => {
  assert.equal(JSON.parse(read('package.json')).version, '0.2.0');
});
