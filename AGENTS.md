# AGENTS.md

How to work in this repository. It holds intent, direction and ways of working.
Facts that change (versions, counts, file lists) live in the files they
describe, not here.

## What this is for

AI Coder helps any team build with AI coding agents. It is for teams that do
not know where to start. It must stand on its own: a team needs no particular
framework or platform to use it.

## Direction

- **The to-do list is the value, not the score.** Anything a team sees should
  tell them what to do next.
- **Recommend, do not force.** `AGENTS.md` is recommended; a repository that
  keeps its instructions in `CLAUDE.md` still passes. We do not decide a team's
  security posture or who may merge.
- **Claude Code first, others welcome.** The core stays tool-neutral: a skill
  must work for any agent that reads files and runs commands.
- **Generalize by judgment.** A practice belongs here when a team's agent is
  worse off without it. Good hygiene alone does not.
- **Nothing platform-specific.** Parts that only one platform needs stay with
  that platform.
- **The assessment and the method's levels are separate things.**

## Ways of working

- Every change goes through a pull request into `main`. Never push to `main`.
- Every pull request gets an independent review of its final revision before
  it merges. A review by an AI reviewer counts; the author's own reading does
  not. Record what was checked, and by what, on the pull request.
- Run the tests before you push: `node scripts/run-tests.mjs`.
- Test first. A behaviour change comes with a test that fails without it.
  Prove a test by breaking the code.
- Each skill is one self-contained folder under `agents/skills/<name>/` with a
  standard `SKILL.md` (the open Agent Skills format), so any installer that
  reads that format can take it.
- A change to a skill bumps `metadata.version` in its `SKILL.md`.
- Skill scripts use the runtime's built-in modules only. A team must be able to
  run a skill with nothing to install.
- The criteria table is a contract. A change to a criterion, to the table's
  structure or to the start-here list needs the owner's decision, a new table
  version and a changelog entry. An agent working here never changes the table
  to make a repository score better.
- Write for a reader who is new to this: plain words, one term for one thing,
  and no more words than the thought needs. Let each sentence be as long as its
  thought: keep a reason beside what it explains, and keep separate thoughts
  apart. Before you write prose for this repository or its site, skill text
  included, read `WRITING.md`, which shows this with examples. When you finish
  a page or a document, check what you wrote with the `humanizer` skill.
- Keep each fact in one place. Before adding a rule, look for a mechanism that
  removes the problem.
