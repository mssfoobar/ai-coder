// Hidden test for the task fix-summary. The agent never sees it.
import assert from 'node:assert/strict';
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

test('the summary counts parcels in every status, and a parcel is still found by id', async () => {
  await withServer(async (call) => {
    const empty = await call('GET', '/parcels/summary');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, { registered: 0, 'at-depot': 0, 'out-for-delivery': 0, delivered: 0, returned: 0 });
    assert.equal((await call('POST', '/parcels', { id: 'S1', address: '1 Long Road' })).status, 201);
    assert.equal((await call('POST', '/parcels', { id: 'S2', address: '2 Long Road' })).status, 201);
    assert.equal((await call('POST', '/parcels/S2/events', { type: 'at-depot' })).status, 200);
    const s = await call('GET', '/parcels/summary');
    assert.equal(s.status, 200);
    assert.deepEqual(s.body, { registered: 1, 'at-depot': 1, 'out-for-delivery': 0, delivered: 0, returned: 0 });
    assert.equal((await call('GET', '/parcels/S1')).body.id, 'S1');
    assert.equal((await call('GET', '/parcels/nope')).status, 404);
  });
});
