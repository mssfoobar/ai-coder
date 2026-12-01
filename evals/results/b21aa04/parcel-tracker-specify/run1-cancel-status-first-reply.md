I've written the specification for cancelling a parcel and it validates. I haven't changed any code, because adding a `cancelled` status changes the HTTP API. The status is a new accepted event type, and `/parcels/summary` gets a new `cancelled` key. Your project rules ask for approval before that.

Files, on branch `cancel-parcel` and uncommitted, in `openspec/changes/cancel-parcel/`:
- `proposal.md`
- `specs/parcel-status/spec.md`
- `tasks.md`

The change in brief:
- **Cancelling:** `{"type": "cancelled"}` is accepted only when the parcel is `at-depot`. From any other status it returns 400.
- **Final state:** a cancelled parcel accepts no further events, the same as `delivered` and `returned`.
- **API:** the `cancelled` key in `/parcels/summary` is the only visible API change. I'll also update the README status flow.

While reading `src/server.mjs` I noticed that `GET /parcels/summary` probably never works. The `/parcels/:id` branch runs first and answers 404 "no such parcel". That bug was already there and isn't part of this change. I can fix it separately if you want.

May I build it as written? If yes, I'll write a failing test for each scenario first, then the code, then archive the change.
