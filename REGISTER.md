# Register: projects on AI Coder

Each row is one run of the AI Coder minimum on a project's repository: what
it found, on which commit, with which table and skill. A team runs the check
and commits its record, `.ai-coder/minimum.json`, and we copy the row from
that record, never from what someone remembers. The site's
[On AI Coder page](https://aicoder.agilopshub.com/minimum) says what the six
items are and how to run the check.

| Project | Repository | Result | Not met yet | Exceptions | Commit | Date | Table | Skill | Record |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AI Coder (this kit) | `mssfoobar/ai-coder` | not yet, 4 of 6 | `tests_runnable`, `agent_sandboxing` | none | `13f6453` | 2026-12-03 | 1.2 | agent-readiness 0.4.0 | [eval runs](evals/results/2167f12/minimum-kit/summary.json) |
| The pilot | a private repository of the pilot team | not yet, 2 of 6 | `agents_md`, `ownership_documented`, `agent_sandboxing`, `risk_scaled_approval` | none | `664c331` (`develop`) | 2026-12-03 | 1.2 | agent-readiness 0.4.0 | [eval runs](evals/results/2167f12/minimum-pilot/summary.json) |

## How a row gets here

1. The team runs the check in a new session ("Check whether this repository
   is on AI Coder.") and commits `.ai-coder/minimum.json`, with
   `.ai-coder/minimum-exceptions.json` if it has exceptions.
2. The team opens an issue on the kit's repository naming the repository
   and the commit that holds the record.
3. A maintainer adds or updates the project's row from that committed record
   in a pull request. A project has one row, its latest result.

"Not met yet" lists every item whose verdict is not `met`, including one
that is excepted; "Exceptions" names the excepted items and who signed each.
A result of "not yet" is a to-do list for the team, and nothing more.

The first two rows come from the evals, not from a committed record: three
runs of each repository at the commit shown, every run giving every item the
same result (`agreement` in each summary). Neither repository has committed a
record yet. The commit is the one the check read. The kit's row read a commit
of the branch that added the minimum evals, before it merged, so update the
row from the kit's first committed record on `main`. Until then its two open
items, a test command declared at the root and limits on agents, are the
kit's own to-do list. A private repository is named in its row only when its
team agrees.
