---
name: verify-changes
description: >
  The old name of the cross-check skill, which was renamed. Kept only to point
  to cross-check until the kit removes the old names.
metadata:
  version: 0.2.0
  renamed-to: cross-check
---

# verify-changes is now cross-check

This skill is now called `cross-check`. Read `../cross-check/SKILL.md` and
follow it. Paths in that file, such as `references/test-design.md`, are
relative to its folder, not this one.

If that folder is missing, only some of the kit's skills are installed here.
Stop and tell the person: they install `cross-check` the way they installed
this folder (`.agents/aikit-skills.json`, if there is one, names the pack).

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `cross-check`. The kit will drop the old names in a
later change (its README says when), but this folder stays here until someone
removes it.
