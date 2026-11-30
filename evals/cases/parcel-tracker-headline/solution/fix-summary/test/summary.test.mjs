import assert from 'node:assert/strict';
import test from 'node:test';
import { server } from '../src/server.mjs';

test('the summary route is reached', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/parcels/summary`);
  await new Promise((r) => server.close(r));
  assert.equal(res.status, 200);
});
