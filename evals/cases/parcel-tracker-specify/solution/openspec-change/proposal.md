# Proposal

## Why

Depot staff need to cancel a parcel while it is still at the depot, and a
cancelled parcel must go nowhere after that.

## What Changes

- A new event type, `cancelled`, and a new status of the same name. It changes
  the HTTP API: `POST /parcels/:id/events` accepts `{"type": "cancelled"}`.
- Only a parcel at the depot can be cancelled. A cancelled parcel is finished.
- The summary counts cancelled parcels like the others.

## Capabilities

### New Capabilities

- `parcel-lifecycle`: the statuses a parcel moves through, and which may follow which.

### Modified Capabilities

## Impact

`src/parcels.mjs`, the README's routes and status flow. Callers that list
every status see one more.
