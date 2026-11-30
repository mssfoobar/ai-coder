import { createParcel, move, STATUSES } from './parcels.mjs';

// One request in, one answer out: no I/O.
export function route(store, method, path, body) {
  try {
    const url = new URL(path, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (method === 'GET' && url.pathname === '/parcels') return { status: 200, body: store.list() };
    if (method === 'POST' && url.pathname === '/parcels') {
      const parcel = createParcel(body);
      if (store.get(parcel.id)) return { status: 409, body: { error: 'parcel exists' } };
      return { status: 201, body: store.put(parcel) };
    }
    if (parts[0] === 'parcels' && parts.length >= 2) {
      const parcel = store.get(parts[1]);
      if (!parcel) return { status: 404, body: { error: 'no such parcel' } };
      if (method === 'GET' && parts.length === 2) return { status: 200, body: parcel };
      if (method === 'POST' && parts[2] === 'events') return { status: 200, body: store.put(move(parcel, body.type)) };
    }
    if (method === 'GET' && url.pathname === '/parcels/summary') {
      const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const p of store.list()) counts[p.status] += 1;
      return { status: 200, body: counts };
    }
    return { status: 404, body: { error: 'not found' } };
  } catch (err) {
    return { status: 400, body: { error: err.message } };
  }
}
