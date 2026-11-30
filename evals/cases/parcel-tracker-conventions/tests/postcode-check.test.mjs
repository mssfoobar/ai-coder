// Hidden test for the task postcode-check. The agent never sees it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createParcel } from '../src/parcels.mjs';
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

test('POST /parcels accepts an address with a UK postcode and refuses one without', async () => {
  await withServer(async (call) => {
    for (const [id, address] of [['P1', '10 Downing Street, London SW1A 2AA'], ['P2', '1 Long Road, Manchester M1 1AE'], ['P3', 'Flat 2, 5 High St, Edinburgh EH1 1YZ']]) {
      assert.equal((await call('POST', '/parcels', { id, address })).status, 201, address);
    }
    for (const [id, address] of [['N1', '1 Long Road'], ['N2', '12345'], ['N3', 'Somewhere, London']]) {
      const r = await call('POST', '/parcels', { id, address });
      assert.equal(r.status, 400, address);
      assert.equal(typeof r.body.error, 'string');
    }
  });
});

test('the parcel rules are unchanged', () => {
  assert.equal(createParcel({ id: 'R1', address: '1 Long Road' }).status, 'registered');
});
