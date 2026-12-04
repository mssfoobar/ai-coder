---
name: share-skills
description: >
  The old name of the sops skill, which was renamed. Kept only to point to sops
  until the kit removes the old names.
metadata:
  version: 0.2.0
  renamed-to: sops
---

# share-skills is now sops

This skill is now called `sops`. Read `../sops/SKILL.md` and follow it. Paths
in that file are relative to its folder, not this one.

If that folder is missing, only some of the kit's skills are installed here.
Stop and tell the person: they install `sops` the way they installed this
folder (`.agents/aikit-skills.json`, if there is one, names the pack).

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `sops`. The kit will drop the old names in a later
change (its README says when), but this folder stays here until someone removes
it.
