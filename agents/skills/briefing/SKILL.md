---
name: briefing
description: >
  Writes and maintains the repository's instructions for AI agents, putting each
  rule where agents will find it at the right moment, and keeping out anything
  that will go stale. Use it to create a first AGENTS.md, to decide where a new
  rule belongs (the root AGENTS.md, a folder's AGENTS.md, a skill, or the docs),
  and to prune instruction files that have grown, drifted or gone stale. Trigger
  on "write an AGENTS.md", "set up agent instructions for this repo", "where
  should this rule go", "should this be a rule or a skill", "audit / trim / clean
  up our AGENTS.md", "our CLAUDE.md is too long", "the agent keeps ignoring our
  instructions", "make this work in Claude Code and Codex".
metadata:
  version: 0.4.0
---

# Briefing

This skill writes and maintains a repository's instructions for AI agents. It
puts each rule where agents will find it at the right moment, and keeps out
anything that will go stale.

It has three jobs:

- **Create.** Read the repository, ask the team a few questions, and write the
  first `AGENTS.md`.
- **Place.** Decide where a new rule belongs, then write it there.
- **Prune.** Replace versions, status and counts with links; merge duplicates;
  drop rules a tool already enforces; keep the files short.

Two things hold for all three:

- **Ask first, then propose; never rewrite silently.** When a job needs the
  team's answers, ask and stop: write no file until they reply. Every change is
  then shown as a diff, with where each removed line went, and waits for the
  team's approval. A file that exists is not touched before a yes: show the
  diff, or write the proposed version beside it under another name. A new
  instructions file may be written, uncommitted, as the proposal, once the
  questions are answered; a file for another tool waits for agreement first.
  Committing, pushing and deleting always wait for a yes. If the team says no,
  offer to remove the files you wrote.
- **`AGENTS.md` is recommended, not forced.** Most agent tools read it, so one
  file serves them all. If the team keeps its instructions in another file
  (`CLAUDE.md`, a Copilot or Cursor file), say what `AGENTS.md` would give them,
  offer the move as a diff, and if they decline, apply everything below to the
  file they have.

## What the instructions hold

The root instructions file is read at the start of every session, for every
task. It holds what stays true:

- **Intent and direction.** What the project is for, and where it is going.
  If nobody has told you the direction, write the purpose only.
- **Guidelines.** The rules a contributor must follow that the code does not
  show: how to branch, what needs review, and when an agent stops to ask (see
  "The ask-first rule" below).
- **Ways of working.** The practices the team has agreed. For example: "We write
  the specification with OpenSpec before the code."

It never holds information that keeps changing:

- versions of anything;
- the status of work, or what is in progress;
- lists of releases;
- who is doing what;
- counts and measurements (tests, coverage, packages, lines).

Put a link where the changing fact lives instead: the manifest, the tracker, the
changelog. A file that needs editing every time the code changes has content in
the wrong place.

## The ask-first rule

The instructions need one rule that says when an agent stops and asks. Look
for it first: a rule of this kind may already be in an instructions file or
the contribution guide. If the repository has one, point to it and add
nothing more. Only when it has none, write this sentence as it stands:

> Ask before changing anything others depend on that the request didn't name:
> a public contract, stored data, a dependency, or security. Otherwise, just
> do it.

For you, not for the file: "fix it" approves the outcome it asked for, never
a contract change it didn't name. Do not write this into the instructions.

## Three questions for every line

Ask these of each line you write, place or review. They are the whole method.

1. **When does an agent need it?**
   - On every task: the root `AGENTS.md`.
   - Only when working in one folder: that folder's `AGENTS.md`.
   - Only for one kind of task (a release, a migration, a review): a skill.
   - Never while working, only to understand why: the docs, or a decision record.
2. **Will it still be true next month?** If it would change with the next
   release, refactor or reassignment, it does not go in. Link to where it lives.
3. **Is it already enforced, or can the agent find it?** If a linter, a hook or
   CI enforces it, or the agent can read it from a manifest or the code, leave
   it out. Keep one line only when breaking the rule is costly before the tool
   catches it; name the check in that line.

| The rule is needed | It goes in | It loads |
|---|---|---|
| On every task, anywhere in the repository | Root `AGENTS.md` | Every session |
| Only inside one folder | `<folder>/AGENTS.md` | When the agent works there |
| For one kind of task | A skill (`SKILL.md`) | When the task calls for it |
| To explain a decision | Docs or a decision record | Never by itself; link to it |

A nested file adds rules for its folder. It never relaxes or contradicts the
root: tools differ on which file wins, so a contradiction gives different
agents different rules. If an agent working elsewhere could break a rule
without knowing the folder's file exists, keep one line of it in the root.

### The narrowest level, in the most portable form

Question 1 says when a rule is needed. Where it lives also depends on whom it
covers: put it at the narrowest level that covers it, in the form that the
most agent tools read, so that the team is not locked into one tool. When the
team uses more than one agent tool, use a tool's own format only when the
guidance is about that tool, or needs a feature only that tool has.

| The guidance covers | It lives in |
|---|---|
| The organisation, across its repositories | Skills, shared through a registry such as the AI Coder kit's |
| One person, across their repositories | One file of their own, linked into each tool's user file (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`) |
| The repository, or one folder in it | `AGENTS.md`, and that folder's own `AGENTS.md` |
| How one tool behaves | That tool's own files: `.claude/rules/` (which can load a rule only for files matching a pattern), Cursor rules, settings and hooks |

This is a recommendation, not a ban on a tool's own files. `.claude/rules/`
suits a team that uses only Claude Code, guidance about Claude Code itself, or
a rule that should load only for matching files. The risk is a team that uses
several agents and puts knowledge of the repository there, where the other
agents never see it. When you find that, propose the move to `AGENTS.md` and
say why; whether to move it is the team's call.

## How to write a line

- Write an instruction, not a description. "Run the linter before committing",
  not "We have a convention that the linter is run".
- Add the reason in a few words when it is not obvious. An agent follows a rule
  better when it knows what the rule protects. Use the reason the team or the
  repository gives. Do not invent one.
- Keep sections short. A section that needs more than a few lines is usually a
  folder's file, a skill or a document.
- Keep the root file short. Under about 150 lines is a good target; one tool
  reads at most 32 KiB across the root and nested files together, and long files
  are followed less well everywhere.

## Create

Use this when the repository has no instructions file, or the team asks for a
fresh one. It is also the job to call when setting a repository up for agents.

1. **Read the repository first.** The README, the contribution guide, the
   manifests, the CI configuration, hooks and lint rules, and any instruction
   file that exists for any tool (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`,
   `.github/copilot-instructions.md`, `.cursor/rules/`, `.cursorrules`). Note
   what is already enforced by a tool: those rules stay out.
2. **Ask the team a few questions.** Ask only what the repository does not
   answer, at most five, in one round. The useful ones:
   - What is this project for, and where is it heading?
   - How does a change get in: branches, pull requests, who or what reviews?
   - Which actions must an agent propose first, and wait for a yes?
   - Which ways of working has the team agreed (specification first, test first,
     how work is tracked)?
   - Which agent tools does the team use, and does anyone keep a `CLAUDE.md`
     of their own, in the repository or in a folder above it?
   Ask before you draft: end your reply on the questions, and write no file
   until the team answers. A question the request already answers is not
   asked again. Draft without answers only when the team says nobody can
   answer, or tells you to go ahead without them; then draft from what the
   repository supports, and put the open questions at the top of your reply.
3. **Draft the file.** Use the three questions on every line. A first file is
   often 30 to 60 lines, and shorter when the repository supports less. Do not
   fill sections for the sake of having them.
   A line is supported when a document in the repository states it (the README,
   a contribution guide, a pull request template), or the team said it. A rule
   you worked out from the shape of the code is a guess: leave it out of the
   file and ask it as a question. A short true file is better than a full one
   that is partly invented.
4. **Show it as a diff and wait.** For a new file the diff is the whole file.
   Say what you left out and why: enforced by a
   tool, discoverable, volatile, or not supported yet (a guess, listed as a
   question).
5. **Check that the tools the team named will load it.** See
   [references/tool-loading.md](references/tool-loading.md), and warn about any
   trap that applies. Do not add files for other tools unless a trap requires
   one and the team agrees.

## Place

Use this when someone has a new rule, or asks where something belongs.

1. Ask the three questions of the rule.
2. If it fails question 2 or 3, say so and propose what to do instead: a link, a
   lint rule, or nothing.
3. Otherwise name the one place it goes, and check that no line there already
   says it. Merge with an existing line where one exists.
4. Write it as one or two lines, show the diff, and wait for a yes.

A procedure with several steps that is needed now and then is a skill, not a
section. A reason that takes a paragraph is a document; the instructions file
keeps one line and the link.

## Prune

Use this when the instructions have grown, or agents have stopped following
them.

1. **List the files** every tool would load, with their sizes: the root file,
   nested files, tool-specific files, rule folders and skills.
2. **Go through them line by line** with the three questions, and sort each
   line or block:
   - **Keep.**
   - **Move:** to a folder's file, to a skill, or to the docs. Leave one line
     and a link in the root where question 1 says the root still needs it.
   - **Link:** a version, status, count or list becomes a link to where it lives.
   - **Merge:** two lines that say one thing become one, in one place.
   - **Drop:** a tool enforces it, or the agent can find it.

   Before you drop or move a line, check the other end. Open the check and see
   that it covers the rule. Open the destination and see that it says the same
   thing; if it does not, the move includes writing it there, and a file that
   does not exist yet is named as new. What you cannot check, mark "needs
   checking" and keep until someone has.

   When the root and a folder's file say the same thing, the folder's file is
   its home. The root keeps one line only if an agent working elsewhere could
   break the rule.

   A line that mixes a rule to keep with detail to drop may be split. Shorten
   the wording if you like, but the rule must mean what it meant before.
3. **Report before you change anything:** a table of what you would keep, move,
   link, merge and drop, each with its reason and its destination, and the line
   count before and after.
4. **Show the change as a diff and wait for approval.** Nothing is deleted
   without a line saying where it went, or why it is gone.

If the root is still long after this, say so and name the next moves that
would shorten it most. Do not cut rules to reach a number.

Do not prune rules the team owns into nothing. If a rule looks wrong or
outdated, flag it as a question; whether it still holds is the team's call.

## Tool traps

Each tool decides for itself which files it loads, and some combinations fail
without a message. The one to check for on every job:

**Claude Code stops reading `AGENTS.md` when it finds a `CLAUDE.md`.** A
`CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the folder the session
starts in, or in any folder above it, makes Claude Code read those and skip
`AGENTS.md`, without saying so. A parent folder's file is enough, and so is a
developer's own uncommitted `CLAUDE.local.md`. Either of these fixes it:

- the user sets **Project instructions** to `claude-md-and-agents-md` (in
  Claude Code, `/config`);
- the repository adds a one-line `CLAUDE.md` holding `@AGENTS.md`.

A folder whose `CLAUDE.md` holds real rules, with no `AGENTS.md` beside it, is
the same trap from the other side: only Claude Code reads those rules. Propose
moving them into an `AGENTS.md` there.

You often cannot see the folders above the repository, or a developer's own
files. Then give the warning anyway, say what to look for, and offer the
one-line `CLAUDE.md` as a separate, optional part of the proposal: it covers
every developer whatever their set-up. Do not add it unless the team agrees.
Some Claude Code sessions cannot read `AGENTS.md` at all, such as older
versions; the reference lists them. They need that one-line file too.

[references/tool-loading.md](references/tool-loading.md) has the details, the
other tools, and how to check what a session actually loaded.
