# sops

Stage 4 of AI Coder, SOPs (standard operating procedures): a team turns one job
it repeats into a skill, tests it in a fresh session, and lists it in its pack
(`agents/pack.json`) so other teams can take it at a pinned commit.

It writes the skill with Anthropic's `skill-creator` where that is installed
(`registry/manifest.json` lists it, pinned and scanned) and adds only the steps
around it: asking the team, the cold test, the pack entry and the hand-over.

Ask your agent:

> Write a skill for how we do this job: <the job>.

Proved by the eval case `parcel-tracker-share` (`evals/README.md`).
