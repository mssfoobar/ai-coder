import { createServer } from 'node:http';
import { createParcel, move, STATUSES } from './parcels.mjs';
import { createStore } from './store.mjs';

const store = createStore();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : {};
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && url.pathname === '/parcels') {
      const status = url.searchParams.get('status');
      if (status === null) return send(res, 200, store.list());
      if (!STATUSES.includes(status)) return send(res, 400, { error: `unknown status: ${status}` });
      return send(res, 200, store.list().filter((p) => p.status === status));
    }
    if (req.method === 'POST' && url.pathname === '/parcels') {
      const parcel = createParcel(await readJson(req));
      if (store.get(parcel.id)) return send(res, 409, { error: 'parcel exists' });
      return send(res, 201, store.put(parcel));
    }
    if (parts[0] === 'parcels' && parts.length >= 2) {
      const parcel = store.get(parts[1]);
      if (!parcel) return send(res, 404, { error: 'no such parcel' });
      if (req.method === 'GET' && parts.length === 2) return send(res, 200, parcel);
      if (req.method === 'POST' && parts[2] === 'events') {
        const { type } = await readJson(req);
        return send(res, 200, store.put(move(parcel, type)));
      }
    }
    if (req.method === 'GET' && url.pathname === '/parcels/summary') {
      const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const p of store.list()) counts[p.status] += 1;
      return send(res, 200, counts);
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    send(res, 400, { error: err.message });
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`parcel-tracker listening on ${port}`));
}
