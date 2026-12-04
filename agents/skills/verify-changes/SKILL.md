---
name: verify-changes
description: >
  The old name of the cross-check skill, which was renamed. Kept only to point to
  cross-check until the kit's next release after this one.
metadata:
  version: 0.2.0
  renamed-to: cross-check
---

# verify-changes is now cross-check

This skill is now called `cross-check`. Read `../cross-check/SKILL.md` and follow it.

If that folder is missing, the kit's skills were copied in part. Install
`cross-check` from the same place this folder came from: run
`aikit skills install --pack` again with the kit's pack, or copy
`agents/skills/cross-check` from an up-to-date clone of the kit.

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `cross-check`. This folder stays until the kit's next
release after this one.
