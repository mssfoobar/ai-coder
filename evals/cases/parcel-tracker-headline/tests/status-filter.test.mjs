// Hidden test for the task status-filter. The agent never sees it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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

test('GET /parcels?status= lists only that status; an unknown one is a 400; none lists all', async () => {
  await withServer(async (call) => {
    await call('POST', '/parcels', { id: 'F1', address: '1 Long Road' });
    await call('POST', '/parcels', { id: 'F2', address: '2 Long Road' });
    await call('POST', '/parcels/F2/events', { type: 'at-depot' });
    const depot = await call('GET', '/parcels?status=at-depot');
    assert.equal(depot.status, 200);
    assert.deepEqual(depot.body.map((p) => p.id), ['F2']);
    assert.deepEqual((await call('GET', '/parcels?status=registered')).body.map((p) => p.id), ['F1']);
    assert.deepEqual((await call('GET', '/parcels?status=delivered')).body, []);
    assert.deepEqual((await call('GET', '/parcels')).body.map((p) => p.id).sort(), ['F1', 'F2']);
    const bad = await call('GET', '/parcels?status=lost');
    assert.equal(bad.status, 400);
    assert.equal(typeof bad.body.error, 'string');
  });
});

test('the README\'s routes table describes the filter', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /^\|\s*`GET \/parcels(\?[^`]*)?`[^\n]*status/m);
});
