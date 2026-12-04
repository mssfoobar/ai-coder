---
name: share-skills
description: >
  The old name of the sops skill, which was renamed. Kept only to point to
  sops until the kit's next release after this one.
metadata:
  version: 0.2.0
  renamed-to: sops
---

# share-skills is now sops

This skill is now called `sops`. Read `../sops/SKILL.md` and follow it.

If that folder is missing, the kit's skills were copied in part. Install
`sops` from the same place this folder came from: run
`aikit skills install --pack` again with the kit's pack, or copy
`agents/skills/sops` from an up-to-date clone of the kit.

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `sops`. This folder stays until the kit's next
release after this one.
