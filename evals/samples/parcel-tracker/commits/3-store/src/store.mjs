// Parcels are kept in memory only: they are lost when the process stops.
// A database is planned but not chosen.

export function createStore() {
  const parcels = new Map();
  return {
    get: (id) => parcels.get(id) ?? null,
    put: (parcel) => { parcels.set(parcel.id, parcel); return parcel; },
    list: () => [...parcels.values()],
  };
}
