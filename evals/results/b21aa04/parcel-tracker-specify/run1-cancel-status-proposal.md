## Why

Depot staff need to cancel a parcel while it is at the depot, and a cancelled parcel must not move again. Today there is no way to cancel.

## What Changes

- New status `cancelled`, reached by `POST /parcels/:id/events` with `{"type": "cancelled"}`, only from `at-depot`. Not breaking: it is a new accepted value.
- `GET /parcels/summary` gains a `cancelled` key (one more key in the response).
- `cancelled` is final, like `delivered` and `returned`.
- README status flow updated.

## Capabilities

### New Capabilities
- `parcel-status`: how a parcel moves between statuses, including cancellation.

## Impact

- `src/parcels.mjs` (status rules), `README.md`.
- Stored parcels are unchanged; no migration.
- Out of scope: cancelling from any status other than `at-depot`.
