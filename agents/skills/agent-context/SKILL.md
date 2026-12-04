---
name: agent-context
description: >
  The old name of the briefing skill, which was renamed. Kept only to point to
  briefing until the kit's next release after this one.
metadata:
  version: 0.3.0
  renamed-to: briefing
---

# agent-context is now briefing

This skill is now called `briefing`. Read `../briefing/SKILL.md` and follow it.

If that folder is missing, the kit's skills were copied in part. Install
`briefing` from the same place this folder came from: run
`aikit skills install --pack` again with the kit's pack, or copy
`agents/skills/briefing` from an up-to-date clone of the kit.

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `briefing`. This folder stays until the kit's next
release after this one.
