---
name: agent-context
description: >
  The old name of the briefing skill, which was renamed. Kept only to point to
  briefing until the kit removes the old names.
metadata:
  version: 0.4.0
  renamed-to: briefing
---

# agent-context is now briefing

This skill is now called `briefing`. Read `../briefing/SKILL.md` and follow it.
Paths in that file, such as `references/tool-loading.md`, are relative to its
folder, not this one.

If that folder is missing, only some of the kit's skills are installed here.
Stop and tell the person: they install `briefing` the way they installed this
folder (`.agents/aikit-skills.json`, if there is one, names the pack).

Tell the person that the old name may still be written in their own files: a
line in `AGENTS.md` or `CLAUDE.md`, their pack (`agents/pack.json`), or their
docs. They can change it to `briefing`. The kit will drop the old names in a
later change (its README says when), but this folder stays here until someone
removes it.
