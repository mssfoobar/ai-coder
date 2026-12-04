# briefing

A skill that writes and maintains the repository's instructions for AI agents,
putting each rule where agents will find it at the right moment, and keeping
out anything that will go stale.

## What it does

- **Create.** It reads the repository, asks the team a few questions, and
  writes the first `AGENTS.md`. Use it when you set a repository up for agents.
- **Place.** It decides where a new rule belongs (the root `AGENTS.md`, a
  folder's `AGENTS.md`, a skill, or the docs), then writes it there.
- **Prune.** It replaces versions, status and counts with links, merges
  duplicates, drops rules a tool already enforces, and keeps the files short.

## How it works

It asks the same three questions of every line:

1. Is it needed on every task, in one folder only, or for one kind of task?
2. Will it still be true next month?
3. Is it already enforced by a tool, or can the agent find it in the code?

It puts each rule at the narrowest level that covers it, in the form most
agent tools read. A tool's own files, such as `.claude/rules/`, are for a team
that uses only that tool, guidance about that tool, or a feature only it has;
this is a recommendation, not a ban.

It proposes every change as a diff for the team to approve. It never rewrites
your instructions silently, and it does not touch an existing file before you
say yes.

It warns about tool traps. The main one: a `CLAUDE.md` in the repository or in
a folder above it makes Claude Code skip `AGENTS.md` without saying so. The fix
is a user setting, or a one-line `CLAUDE.md` that imports `AGENTS.md`.

## What it will tell you to keep out

`AGENTS.md` holds the project's intent and direction, its guidelines, and the
ways of working the team has agreed. It does not hold what keeps changing:
versions, status, release lists, who is doing what, or counts. Those become
links to where the fact lives.

`AGENTS.md` is recommended, not forced. If your instructions live in another
tool's file and you want to keep them there, the skill applies the same rules
to that file.

## Using it

Ask your agent, for example:

- "Write an AGENTS.md for this repository."
- "Where should this rule go: every pull request needs a linked issue?"
- "Our AGENTS.md has grown. Prune it and show me what you would change."

## Files

- `SKILL.md`: what the agent follows.
- `references/tool-loading.md`: how Claude Code and Codex load instruction
  files, and the traps, with the date each was checked.
