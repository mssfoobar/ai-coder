---
name: specify-changes
description: >
  The old name of the go-no-go skill, which was renamed. Kept only to point to
  go-no-go until the kit removes the old names.
metadata:
  version: 0.2.0
  renamed-to: go-no-go
---

# specify-changes is now go-no-go

This skill is now called `go-no-go`. Read `../go-no-go/SKILL.md` and follow it.
Paths in that file are relative to its folder, not this one.

If that folder is missing, only some of the kit's skills are installed here.
Stop and tell the person: they install `go-no-go` the way they installed this
folder (`.agents/aikit-skills.json`, if there is one, names the pack).

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `go-no-go`. The kit will drop the old names in a
later change (its README says when), but this folder stays here until someone
removes it.
