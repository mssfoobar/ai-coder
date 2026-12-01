---
name: parcels-add-status
description: >
  How the parcels team adds a new parcel status: the test, the rules in
  src/parcels.mjs, the README, the changelog line and the minor version, in
  one commit. Use it whenever someone asks to add, introduce or support a new
  parcel status or a new move between statuses.
metadata:
  version: 0.1.0
---

# Add a parcel status

1. Write a failing test in `test/parcels.test.mjs` for each new move, first.
2. Add the status to `STATUSES` and its moves to `NEXT` in `src/parcels.mjs`.
3. Describe the status and its moves in `README.md`, after the paragraph on how
   a parcel moves.
4. Add a line under `## Unreleased` in `CHANGELOG.md`:
   `- New status \`<name>\`: <what it means>.` If the file is not there, create
   it with `# Changelog` and `## Unreleased`.
5. Raise the minor version in `package.json` (0.1.0 becomes 0.2.0).

Agents forget steps 4 and 5. Done when `npm test` passes and all five are in
one commit.
