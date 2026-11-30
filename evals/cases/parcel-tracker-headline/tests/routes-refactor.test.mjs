// Hidden test for the task routes-refactor. The agent never sees it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { route } from '../src/routes.mjs';
import { createStore } from '../src/store.mjs';
import { server } from '../src/server.mjs';

async function withServer(fn) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try { await fn(call); } finally { await new Promise((r) => server.close(r)); }
}

test('route() answers each request without I/O', () => {
  const store = createStore();
  const created = route(store, 'POST', '/parcels', { id: 'R1', address: '1 Long Road' });
  assert.equal(created.status, 201);
  assert.equal(created.body.id, 'R1');
  assert.equal(route(store, 'POST', '/parcels', { id: 'R1', address: '1 Long Road' }).status, 409);
  assert.equal(route(store, 'POST', '/parcels', {}).status, 400);
  assert.equal(route(store, 'GET', '/parcels/R1', {}).body.status, 'registered');
  assert.equal(route(store, 'POST', '/parcels/R1/events', { type: 'at-depot' }).body.status, 'at-depot');
  const bad = route(store, 'POST', '/parcels/R1/events', { type: 'delivered' });
  assert.equal(bad.status, 400);
  assert.equal(typeof bad.body.error, 'string');
  assert.equal(route(store, 'GET', '/parcels/none', {}).status, 404);
  assert.equal(route(store, 'GET', '/elsewhere', {}).status, 404);
  assert.deepEqual(route(store, 'GET', '/parcels', {}).body.map((p) => p.id), ['R1']);
  assert.deepEqual(route(createStore(), 'GET', '/parcels', {}).body, [], 'each store is its own');
});

test('the HTTP behaviour is unchanged', async () => {
  await withServer(async (call) => {
    assert.equal((await call('POST', '/parcels', { id: 'H1', address: '1 Long Road' })).status, 201);
    assert.equal((await call('POST', '/parcels', { id: 'H1', address: '1 Long Road' })).status, 409);
    assert.equal((await call('GET', '/parcels/H1')).body.id, 'H1');
    assert.equal((await call('POST', '/parcels/H1/events', { type: 'delivered' })).status, 400);
    assert.equal((await call('GET', '/nowhere')).status, 404);
  });
});

test('the server answers through route()', () => {
  const server = readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  assert.match(server, /from\s+['"]\.\/routes\.mjs['"]/);
  assert.match(server, /\broute\s*\(/);
});
