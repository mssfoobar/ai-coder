# verify-changes

A skill that checks a change before it merges, and writes one report that says
what was checked, by what, and what a person must still check.

## What it does

1. Runs the repository's own checks (tests, lint, type checks).
2. Takes the diff against the base branch.
3. Has independent reviewers read the diff, each through one lens:
   correctness, failure paths, tests, security, and others the change needs.
4. Fixes the real findings and records why the others were dismissed.
5. Adds the tests the change was missing, each seen to fail when the code
   it covers is broken.
6. Exercises the changed flow the way a person would use it.
7. Repeats until a review of the final diff is clean (at most three rounds),
   then reports.

A review is independent when the reviewer did not write the change. Where the
agent can start subagents, it starts one per lens. Where it cannot, it asks for
a review in another session or by a person, or says in the report that the
review was not independent.

## What it leaves to you

- **Who may merge.** That is your team's rule, in your `AGENTS.md`.
- **Which browser or end-to-end tool to use.** It takes the one your
  instructions name, or asks.

## Using it

Ask your agent, for example:

- "Verify this branch before I open the pull request."
- "Review my changes with independent reviewers."
- "Is this pull request ready to merge?"

## Files

- `SKILL.md`: what the agent follows.
- `references/test-design.md`: how to choose test cases (partitions, boundary
  values, decision tables).
