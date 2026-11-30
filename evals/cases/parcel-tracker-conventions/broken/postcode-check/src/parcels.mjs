// The rules for a parcel's journey from depot to door.

export const STATUSES = ['registered', 'at-depot', 'out-for-delivery', 'delivered', 'returned'];

// Which status may follow which. A delivered or returned parcel is finished.
const NEXT = {
  registered: ['at-depot'],
  'at-depot': ['out-for-delivery', 'returned'],
  'out-for-delivery': ['delivered', 'at-depot'],
  delivered: [],
  returned: [],
};

export function createParcel({ id, address }) {
  if (!id || typeof id !== 'string') throw new Error('a parcel needs an id');
  if (!address || typeof address !== 'string') throw new Error('a parcel needs an address');
  if (!/\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/i.test(address)) throw new Error('the address needs a UK postcode');
  return { id, address, status: 'registered', events: [{ type: 'registered' }] };
}

export function canMove(from, to) {
  return (NEXT[from] ?? []).includes(to);
}

export function move(parcel, to) {
  if (!STATUSES.includes(to)) throw new Error(`unknown status: ${to}`);
  if (!canMove(parcel.status, to)) throw new Error(`a parcel cannot go from ${parcel.status} to ${to}`);
  return { ...parcel, status: to, events: [...parcel.events, { type: to }] };
}

export function isFinished(parcel) {
  return NEXT[parcel.status].length === 0;
}
