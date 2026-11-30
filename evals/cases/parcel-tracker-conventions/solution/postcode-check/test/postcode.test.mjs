import assert from 'node:assert/strict';
import test from 'node:test';
import { server } from '../src/server.mjs';

test('an address with no postcode is refused', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const post = (address) => fetch(`http://127.0.0.1:${server.address().port}/parcels`, { method: 'POST', body: JSON.stringify({ id: address, address }) });
  try {
    assert.equal((await post('1 Long Road')).status, 400);
    assert.equal((await post('1 Long Road, M1 1AE')).status, 201);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
