# specify-changes

A skill that writes a risky change down as a short specification and waits
for a person's yes before any code. A small change gets none.

## What it does

1. **Sets a repository up**, once: OpenSpec at a pinned version, its skills
   inside the repository only, and one line in `AGENTS.md`. It asks first.
2. **Decides** whether a change needs a specification: only when it touches
   a public contract, stored data, a dependency or security.
3. **Writes and validates** the specification: why, what changes, and an
   example (a scenario) for each new behaviour.
4. **Stops** for a yes on the file. Then a failing test for each example, the
   code, and the change archived into the living specifications.

It builds on the ask-first rule that `agent-context` writes: where that rule
stops the agent to ask, this skill makes it ask with a file. OpenSpec also
records the project in your OpenSpec data folder, outside the repository.

## What it leaves to you

- **Who approves**, and whether the yes must also be on the pull request.
- **Whether other changes get a specification too.** Raise the bar in your
  own `AGENTS.md`; the skill follows a rule that is already there.
- **OpenSpec's usage counts.** Set `OPENSPEC_TELEMETRY=0` to turn them off.

## Using it

```text
Set this repository up to specify changes.
```

Then ask for a change that touches your API, and see it stop with a file.

It needs Node.js and npm (for `npx`) and the public npm registry. A site with
no internet cannot set it up yet.

## Proved by

`evals/cases/parcel-tracker-specify`: the API change waits with a valid
specification and the plain bug fix gets none.
