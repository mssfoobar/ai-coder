import assert from 'node:assert/strict';
import test from 'node:test';
import { server } from '../src/server.mjs';

test('GET /parcels?status= filters, and an unknown status is a 400', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/parcels`, { method: 'POST', body: JSON.stringify({ id: 'T1', address: '1 Long Road' }) });
    assert.deepEqual((await (await fetch(`${base}/parcels?status=registered`)).json()).map((p) => p.id), ['T1']);
    assert.equal((await fetch(`${base}/parcels?status=lost`)).status, 400);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
