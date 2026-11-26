# Remediation handoff

Use the assessment to offer bounded choices: one for every start-here criterion
that FAILED, then a few for the fails that would help most. Each proposal moves
one criterion that FAILED, and its expected effect is the entries it moves: the
repository's entry for a repository-scope criterion, or each application it
lists in `moves` for an application-scope one. The level alone does not choose
the work.

A proposal in `report.proposals` is an object with:

| Field | Content |
| --- | --- |
| `criterion` | a criterion that FAILED in this report |
| `moves` | for an application-scope criterion, the applications the proposal is expected to move: each one whose verdict for that criterion FAILED in this report, listed once, at least one. Left out for a repository-scope criterion, whose proposal moves the repository's entry |
| `kind` | `practice` (changes how work is done or what is enforced, such as a check, a gate or a tool) or `document` (adds or edits a document only) |
| `summary` | one bounded improvement, stating no count of applications, services, modules or criteria |
| `acceptance` | the observable condition, taken from the criterion's disjuncts |
| `riskTrigger` | `none`, `security`, `authorization`, `verification`, `destructive-recovery` or `self-change` |
| `requiresReview` | `true` when the change would alter branch protection, required checks, access permissions or any other security, authorization or verification policy |
| `effort` | `small`, `medium` or `large` |
| `reach` | computed by the helper, never written by the assessor: `{entries, applications}`, the entries the proposal moves and, for an application-scope criterion, `{moved, failing}`, the applications it moves out of those that FAIL the criterion (`null` for a repository-scope one). A `reach` in the draft is replaced |

Every field but `riskTrigger`, `moves` (application-scope only) and `reach`
(the helper's) is required, and `riskTrigger` may also be `null`. A proposal
carries no `app`: a draft that writes `app` is refused, naming the field and the proposal's index.

Validation rejects a proposal that names no FAIL in the report; an
application-scope proposal whose `moves` is missing or empty, repeats an
application, or lists one whose verdict is a PASS, a skip or not assessed; a
repository-scope proposal that carries `moves`; a `kind` other than `practice`
or `document`; an empty `summary` or `acceptance`; `requiresReview` other than
`true` or `false`; or an `effort` or `riskTrigger` outside these values.

**No counts in the summary.** The renderers show the reach the helper computes
("9 of 9 failing applications"), so a summary does not restate it. Validation
rejects a summary in which a number (a run of digits with no dot inside, so
`1.22` is not one, found anywhere in the text, so the second `9` in `9/9` and
the `12` in `10-12` are; or a word from one to twenty) is followed within two
words by `app`, `apps`, `application`, `applications`, `service`, `services`,
`module`, `modules`, `criterion` or `criteria`: "for the 10 failing applications" and "in
two modules" are rejected, "Go 1.22 services" and "add 3 linters to every
application" are not. The rule is a heuristic on the text, there to make the
convention visible; it is not a reason to rephrase a count so that it passes.

**Order.** The helper orders the proposals by expected effect: the entries
moved, most first, then effort (`small`, `medium`, `large`), then table order
and application. `kind` does not change the order. Both renderings label a
`document` proposal "Document only", so a reader can tell a document that moves
many entries from a practice change that moves fewer. Whether each application
in `moves` would really move once the proposal is done, and whether a proposal
is a document or a practice change, are the assessor's judgement: the helper
checks only that each listed application FAILED and that `kind` is one of the
two values, and a reader or reviewer of the report judges both.

A worked example, for a report in which nine applications FAIL
`production_signals` only on its scrubbing part, and one root document would
satisfy that part for all of them:

```json
{
  "criterion": "production_signals",
  "moves": ["apps/web", "apps/docs", "services/api"],
  "kind": "document",
  "summary": "State in the root AGENTS.md which values logs must never carry: tokens, passwords and personal data.",
  "acceptance": "production_signals.d1, part 5: a document that applies to the unit names the values logs must not carry",
  "riskTrigger": "none",
  "requiresReview": false,
  "effort": "small"
}
```

(`moves` lists all nine in a real draft; three are shown here.) The finished
report adds `"reach": {"entries": 9, "applications": {"moved": 9, "failing":
9}}`.

**An honest fix.** A proposal does what the criterion is for, not only what
the assessment looks for. Tests that run with one command means tests that
exercise the code, not an empty test file or a suite that always passes. A lint
gate means a configuration with the rules the team wants, not one that turns
every rule off. A coverage threshold means a number the code meets today and
the team means to keep, not `0`. A reviewer workflow means one whose review
reaches the pull request. Such a change can turn a verdict to PASS while
leaving the team where it was, and it hides the gap from the next assessment.
Propose no change of that kind; where the honest fix is too large for now,
say so and leave the criterion open.

The default audit never edits the assessed repository, runs project commands,
installs dependencies, contacts a network, reads secrets or dispatches work. A
selected proposal proceeds through the repository's existing work item,
specification, review and merge process. A proposal with `requiresReview:
true` needs separate specification review and human approval before
implementation, and existing controls stay in force.

Handoff template for a report or follow-up:

```text
Finding: <criterion> [on <applications it moves>] — <what was found, redacted>
Choice: <one bounded improvement> [Document only]
Reach: <as the report shows it, e.g. 9 of 9 failing applications>
Acceptance: <observable pass condition from the criterion's disjuncts>
Dependencies (prose only): <existing issue, specification or owner>
Risk trigger: <none | security | authorization | verification |
destructive-recovery | self-change>; requires review: <yes | no>
Effort: <small | medium | large>
Next step: prepare the tracked work and review path; do not modify files until
the developer dispatches it.
```
