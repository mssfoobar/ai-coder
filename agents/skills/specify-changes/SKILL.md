---
name: specify-changes
description: >
  The old name of the go-no-go skill, which was renamed. Kept only to point to
  go-no-go until the kit's next release after this one.
metadata:
  version: 0.2.0
  renamed-to: go-no-go
---

# specify-changes is now go-no-go

This skill is now called `go-no-go`. Read `../go-no-go/SKILL.md` and follow it.

If that folder is missing, the kit's skills were copied in part. Install
`go-no-go` from the same place this folder came from: run
`aikit skills install --pack` again with the kit's pack, or copy
`agents/skills/go-no-go` from an up-to-date clone of the kit.

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `go-no-go`. This folder stays until the kit's next
release after this one.
