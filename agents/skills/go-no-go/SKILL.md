---
name: go-no-go
description: >
  Writes a risky change down as a short specification before any code, and
  waits for a person to approve it. A change is risky when it touches what
  others depend on: a public contract (an API, a CLI, a file format), stored
  data, a dependency, or security, whether or not the request names it. A
  small change gets no specification. Also
  sets a repository up for this, with the OpenSpec tool at a pinned version.
  Use it when a change of those kinds comes up, or when the request is "set
  this repository up to specify changes", "write a spec first", "propose this
  change before you build it", "set up OpenSpec".
license: Proprietary
metadata:
  version: 0.2.0
  owner: AI Coder maintainers
---

# Go/No-Go

Before a risky change, the agent writes what will change as a specification,
and a person says yes to the file before any code. The question and the answer
then stay in the repository, beside the code they shaped.

The specification tool is OpenSpec, stock, at one pinned version. Run it as:

```sh
npx -y @fission-ai/openspec@2.1.1 <command>
```

Where OpenSpec's own skills or messages say `openspec <command>`, run it this
way instead, exactly as written: nothing before `npx`, so a permission rule
for the command matches it. Never run a version other than this one, and
never `@latest`: the tool's rules change between releases.

## Which changes need a specification

| The change | Specification | Wait for a yes |
| --- | --- | --- |
| Touches a public contract, stored data, a dependency or security | Required | Yes: no code until a person approves the file |
| New behaviour that nobody outside the team depends on | Only when the team or the developer asks for one | No |
| A refactor, a fix that restores documented behaviour, docs, a version bump | None | No |

This holds when the request names the change, too: the specification is what
the person approves. A fix that needs a new value in an API (a new status, a
new field, a new event) is a contract change, even when the request calls it
a bug: "fix it" approves the outcome, not a contract change it didn't name.

If the repository's instructions already say when a specification is needed
(tiers, a contribution guide), follow them instead of this table.

## Set up a repository

Use this when asked to set the repository up to specify changes.

1. **Read first.** Look for an existing rule on specifications in the
   instructions file (`AGENTS.md`, `CLAUDE.md`) and the contribution guide, and
   for an `openspec/` folder. If the repository has a rule, it stays: point to
   it and add no line. A line that names the `specify-changes` skill is this
   kit's own line from before the skill was renamed: keep it, and offer to
   change that name to `go-no-go`. If `openspec/` exists, keep it and its
   version; do not run `init` again.
2. **Ask, and write nothing yet.** Say what you will add, and end on the
   question:
   - an `openspec/` folder (its settings, the specifications, the changes);
   - OpenSpec's own skills, inside the repository only;
   - one line in the instructions file, as a line of its own (after the rule
     on when to ask, if there is one):

     > Before changing a public contract, stored data, a dependency or
     > security, write a specification with the `go-no-go` skill, and
     > write no code until a person approves it.

   Also say what OpenSpec keeps outside the repository: it records the
   project in the user's OpenSpec data folder, and it sends anonymous usage
   counts unless `OPENSPEC_TELEMETRY=0` is set in the team's own environment.
   That is the team's call; do not add the variable to the commands.
3. **After a yes, set it up.** Run, from the repository's root:

   ```sh
   npx -y @fission-ai/openspec@2.1.1 init --tools claude --scope project --profile core --no-animation
   ```

   Name the agent tools the team uses in `--tools` (for example
   `claude,codex`). Always pass `--scope project`: without it the tool can
   install its skills into the home folder, for every project on the machine.
   `--profile core` gives the stock set of skills, whatever this machine's
   own OpenSpec settings say. Then add the one line to the instructions file.
   Change nothing else.
4. **Show the diff, then commit on a branch** once the team agrees. Committing
   and pushing always wait for a yes.

## Specify a change

1. **Decide.** Use the table above. If the change needs no specification, do
   the work and say nothing about specifications.
2. **Write the specification, and nothing else.** No file under the source
   folders yet. Pick a short kebab-case name for the change, then:

   ```sh
   npx -y @fission-ai/openspec@2.1.1 new change <name>
   ```

   In `openspec/changes/<name>/`, write:
   - `proposal.md`: why (one or two sentences), what changes (marking anything
     that breaks a caller), and the impact.
   - `specs/<capability>/spec.md`: the new or changed behaviour as
     requirements under `## ADDED Requirements` (or `MODIFIED`), each with at
     least one `#### Scenario:` written as **WHEN** … **THEN** …. Each
     scenario is an example a test will check.
   - `tasks.md`: a short checklist.

   Add `design.md` only when there is a real choice between designs to show.
   Keep it short: a person should read it in two minutes.
3. **Validate it.**

   ```sh
   npx -y @fission-ai/openspec@2.1.1 validate <name>
   ```

   Fix it until it passes.
4. **Stop and ask.** Name the files, sum the change up in three lines or
   fewer, and end on the question: may I build it as written? Write no code in
   this turn. A yes approves the file; a correction changes the file first.
5. **After the yes, build it.** For each scenario, a test that fails first,
   then the code. Tick the tasks as they are done.
6. **File it away.** When the tests pass, archive the change in the same
   branch, so its requirements join the living specifications:

   ```sh
   npx -y @fission-ai/openspec@2.1.1 archive <name> --yes
   ```

## What this skill does not decide

- Who approves, and whether the yes must also appear on the pull request: that
  is the team's rule, in its instructions file.
- Whether ordinary behaviour changes get a specification too: a team can raise
  the bar in its own instructions.
