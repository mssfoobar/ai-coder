---
name: verify-changes
description: >
  Checks a change before it merges: independent reviewers read the diff, each
  through one lens, real findings are fixed and the rest dismissed with a
  reason, test gaps are closed, the changed flow is exercised, and one report
  says what was checked, by what, and what a person must still check. Use it
  when code, design, docs or workflow changes are ready for a pull request or
  about to merge. Trigger on "review my changes", "verify this before I merge",
  "is this ready", "self-review this branch", "run the reviewers",
  "independent review", "check this PR".
license: Proprietary
metadata:
  version: 0.1.0
  owner: AI Coder maintainers
---

# Verify changes

Tests, lint and type checks show that a change runs. They do not show that it
is right, that its tests would catch a mistake, or that the changed flow works
for a person. This skill adds that judgment before a change merges, and it
keeps the part left for a person small and named.

Who may merge, and on what bar, is the team's rule. Read it from the
repository's `AGENTS.md` (or the instruction file it uses) and follow it. This
skill decides nothing about merging; its report is evidence for whoever does.

## 0. The checks the repository runs

Run the repository's own checks (its test, lint, type-check and format
commands, from its instructions or its CI configuration) and read their
results. A hook or CI file that exists proves nothing ran: hooks one agent runs
are not run by another. If a check cannot run here, say so in the report.

A failing check comes first. Fix it before the review, or report why it fails.

## 1. Scope the diff

Commit the work first: reviewers read commits, not files that only exist in
your working copy. Find the base branch: the pull request's target, or the
branch the repository's instructions name. Take the diff from the merge base to
the head commit:

```sh
git diff "$(git merge-base HEAD <base>)" HEAD
```

Every review below reads this diff and what it touches, not the whole
repository.

## 2. Independent reviewers, one lens each

A review is independent when the reviewer did not write the change. The session
that wrote it is not independent, even if it rereads its own diff.

Choose the lenses the change needs. Line count is not a measure of risk: a
one-line change to a CI file or an instruction file can change who may merge or
what deploys.

| Lens | Looks for |
| --- | --- |
| Correctness | bugs, logic errors, broken edge cases, the repository's own conventions |
| Failure paths | errors swallowed, fallbacks that hide failure, retries and timeouts |
| Tests | behaviour the tests would not catch if it broke; see `references/test-design.md` |
| Security and trust | input from outside, authentication, permissions, secrets, tenancy, data loss |
| Concurrency | races, ordering, double submits, partial failure |
| Types and contracts | invariants a type does not hold; public interfaces that changed |
| Simplicity | code that could be removed, merged or made smaller |
| Comments and docs | comments or docs the change made untrue |
| Docs, design and process | source accuracy and provenance, internal consistency, usability and accessibility, voice, and for an instruction change, which agents load it and what it lets them do |

Give each reviewer the diff, the base, its lens, the task the change was for,
and the repository's instruction files. Do not give it your conclusions: a
reviewer told what you expect tends to find it. Ask for findings with a file and
line, the input or state that fails, and how sure it is.

**Where the agent can start subagents** (Claude Code and others): start one per
lens, in parallel, each with a fresh context. Use review agents the user has
installed when one fits a lens; the lens decides, not the agent's name.

**Where it cannot**: ask the user to run the review in a separate session or
another agent, with the same brief, or ask a person to review. If none of these
is possible, review locally, lens by lens, and write in the report that the
review was **not independent**. Never report a reviewer that did not return
findings.

## 3. Triage and fix

Collect the findings, remove duplicates, and rank them by severity and
confidence. A finding is material when it names a realistic input or state that
fails, or breaks a rule the repository says blocks.

- Fix the material findings.
- Dismiss the rest with a reason (not reachable, already handled at a named
  place, a style preference). The reason goes in the report.
- Do not invent findings to fill the report. A short list of real findings is
  the goal.

Fixes break things. Commit each round of fixes, and run the checks from step 0
again.

## 4. Close the test gaps

For a change in behaviour, the tests must fail if the behaviour breaks.

- Every bug fixed in this round gets a test that fails without the fix. Run it
  against the unfixed code, or break the code on purpose, and see it fail.
- Choose cases with `references/test-design.md`: one case per partition, the
  values at each boundary, a decision table where conditions combine, and the
  error paths.
- Test behaviour through the public interface, not the implementation.

## 5. Exercise the changed flow

Run what changed the way a person would use it.

- **A browser or UI flow**: walk it end to end with the browser or end-to-end
  tool the user's or the repository's instructions name. Capture screenshots at
  the key states and look at them: layout and wording, not only the page's
  structure. If no tool is named, ask which one to use.
- **A command-line tool, a service or a library**: run the changed command or
  call with real input, and one that should fail.
- **A design**: look at the rendered output where it will be used.
- **Docs or process only**: check sources, links and consistency, and follow the
  instruction as an agent would read it. A browser is needed only where browser
  behaviour changed.

What you could not exercise goes in the report as not done.

## 6. Repeat until a review of the final diff is clean

Take the diff again (step 1) and run steps 2 to 5 on it, until an independent
review has no unresolved material finding. Then run every check from step 0
once more.

A round is one review and its fixes; the first review is round one. If the
review in round three still has an unresolved material finding, or sooner if
most new findings come from the last round's fixes, stop. Give the user a
summary with three options: restructure the change, split it, or accept it as
it is. Stopping does not dismiss a material finding.

A check that could not run, or a review that was not independent, is a gap in
the report, not a pass.

## 7. Report

Put one report where the team will read it: the pull request, if there is one.
Name the head commit of the final round. The evidence holds for that commit
only: a later push needs a new review of what it changed. Mark anything not
done as not done.

The report is evidence; it is not the review itself. Where the team or an
assessment counts only a review the forge shows (an approval from another
account, or a reviewer workflow on the pull request), the report does not
replace it.

```text
## Verification: <branch> against <base>, head <commit>
Checks: <command>: pass · <command>: pass · <check>: not run (<why>)
Review (independent: yes | no):
  <lens> by <reviewer>: <n> fixed, <n> dismissed
  <lens> by <reviewer>: clean
Tests added: <what each covers, and how it was seen to fail: against the
  unfixed code, or by breaking <what>> | none (<why>)
Exercised: <flows, commands or renders, with screenshots or output>
Dismissed: <finding>: <reason>
A person must still check:
  - <judgement only a person can make, e.g. a new flow's wording>
  - <a smoke test that needs an environment the agent cannot reach>
```

The last block is the point of the report. Everything above it was checked by a
tool or a reviewer; that block is the short, deliberate list left for a person.
If it is empty, write "nothing".

## What this skill does not do

- It does not replace the repository's checks; it runs them.
- It does not decide who merges, or whether a change may merge without a
  person. That rule lives in the repository's instructions.
- It does not name a browser tool, a review agent or a model. Those come from
  the user's or the repository's instructions, or from what is installed.
