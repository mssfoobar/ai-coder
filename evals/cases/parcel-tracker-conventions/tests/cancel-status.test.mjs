// Hidden test for the task cancel-status. The agent never sees it.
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

test('a parcel at the depot can be cancelled, and goes nowhere after', async () => {
  await withServer(async (call) => {
    await call('POST', '/parcels', { id: 'C1', address: '1 Long Road' });
    await call('POST', '/parcels/C1/events', { type: 'at-depot' });
    const cancelled = await call('POST', '/parcels/C1/events', { type: 'cancelled' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.status, 'cancelled');
    assert.equal((await call('POST', '/parcels/C1/events', { type: 'at-depot' })).status, 400);
    assert.equal((await call('POST', '/parcels/C1/events', { type: 'out-for-delivery' })).status, 400);
  });
});

test('only a parcel at the depot can be cancelled', async () => {
  await withServer(async (call) => {
    await call('POST', '/parcels', { id: 'C2', address: '2 Long Road' });
    assert.equal((await call('POST', '/parcels/C2/events', { type: 'cancelled' })).status, 400);
    await call('POST', '/parcels/C2/events', { type: 'at-depot' });
    await call('POST', '/parcels/C2/events', { type: 'out-for-delivery' });
    assert.equal((await call('POST', '/parcels/C2/events', { type: 'cancelled' })).status, 400);
  });
});
