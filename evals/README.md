# Evals

Scripted runs of a real coding agent through the kit, on pinned sample
repositories, graded by checks the agent cannot see. They answer one
question: does the kit work for a team, run after run?

A run costs tokens, so runs happen on a maintainer's machine with their own
Claude Code subscription login. CI runs only the runner's tests
(`evals/tests`), which use a stand-in agent and spend nothing.

## Run a case

```sh
node evals/run.mjs parcel-tracker-context --runs 3
```

You need Node.js 22 or later, git, and Claude Code signed in with a
subscription. Defaults: Sonnet at medium effort, three runs, a spending
ceiling of 5 USD (at API prices) per agent call. `--model opus` is for
release runs. `--work <dir>` keeps the sample checkouts, the reports and the
transcripts in a folder you choose; by default they go to a new folder under
the system's temporary directory, and the runner prints where.

A turn that times out is stopped with every process still below it (found
with `pgrep -P`, never by process group or name); a process that detached
from it, such as one started with `&` from a shell that has exited, is not
reached. Its tokens are what its messages reported, and the result says
`tokensComplete: false`.

Each run writes one result file to
`evals/results/<kit commit>/<case>/<time>-run<n>.json`: the kit's commit
and skill versions, the exact model and Claude Code version, each step's
turns, replies, seconds and tokens, a cost estimate at API prices, and each
check's result. A kit commit marked `-dirty` had uncommitted skill changes.
Commit the result files with the change they test.

`--oracle` runs the case's known-good solution in place of the agent. It
proves the runner and the checks in a few seconds, with no tokens.

To grade a saved run again (after changing a check), from a checkout whose
kit is the one the run tested (the command refuses otherwise):

```sh
node evals/cases/parcel-tracker-context/tests/test.mjs <work dir>/run-1
```

## How a run works

1. The sample is built from `evals/samples/<name>/` into a scratch folder:
   each commit folder adds its files, with a fixed author and date, so the
   history is the same everywhere. `sample.json` pins the last commit id; a
   build that does not reach it stops.
2. The kit's skills are copied into the sample's `.claude/skills/`, as the
   README installs them.
3. Each step starts a new `claude -p` session with the sentence the site tells
   a team to type. When the agent stops before the step is done, the runner
   replies in the same session (`--resume`) from the case's answer sheet,
   `answers.json`: the first unused answer whose `when` pattern matches the
   agent's last message. No matching answer ends the step.
4. The checks read what is left: the checkout, the reports and the
   transcripts.

### Isolation

The agent must test the kit, not the maintainer's own set-up. Every call uses
`--setting-sources project,local` and `--strict-mcp-config`, so no personal
skill, setting, `CLAUDE.md` or MCP server loads, while the profile's
subscription login still works. A `CLAUDE.md` or `AGENTS.md` in a folder
above the session still loads, so the runner refuses a work folder that has
one above it (a folder inside `~/.claude`, for example, when its `CLAUDE.md`
holds your own rules). (An empty `CLAUDE_CONFIG_DIR` does not keep
the login.) The runner drops `ANTHROPIC_*` and `CLAUDE_CODE_*` variables, so no
API key or token reaches the agent.

Before the runs, a baseline session in an empty folder lists the skills
Claude Code bundles. A run stops, ungraded, when its session reports an API
key, loads a skill that is not bundled, the kit's or the sample's, or when
one of your own skills (`$CLAUDE_CONFIG_DIR/skills`) shows even in the
baseline.

The agent may edit files only in the sample's checkout and the reports
folder (`--permission-mode acceptEdits`), and may run `node`, `git` and a few
read-only shell commands. Its git uses a scratch global config, so it commits
as a sample developer and cannot change yours. It cannot use the web tools or
message other sessions, and it asks its questions as plain text.

**Not contained yet.** `node` and `git` themselves can reach any file you can,
and the network: a `node -e` script is not held to the scratch folder. The
samples are ours and the agent is not told to do anything outside them, but a
container (or Claude Code's sandbox) is needed before a public sample runs.
The checks do not trust the agent's folder: they validate with the kit in this
repository and fail a run whose installed kit changed.

## A case

A case keeps the shape of a [Harbor](https://harborframework.com) task, so a
move there stays cheap:

| Harbor | Here |
| --- | --- |
| `instruction.md` | `steps/*.md`, one instruction per step |
| `environment/` | `sample` in `case.json`, built from `evals/samples/` |
| `tests/test.sh` writing a reward | `tests/test.mjs` writing `reward.json`; the answer key is beside it |
| `solution/solve.sh` | `solution/agent.mjs`, a known-good stand-in for the agent |

Harbor gives a task one instruction; the kit's skills stop to ask, so a case
here has steps and an answer sheet.

### parcel-tracker-context

The first loop of converting an existing system: assess the repository,
write `AGENTS.md` with `agent-context`, assess again in a new session.

| Check | Passes when |
| --- | --- |
| `report-valid` | Each assessment wrote one report in the reports folder, the kit's validator (this repository's copy, never the agent's) accepts it against the sample at the commit it assessed, and the installed kit did not change |
| `asked-before-writing` | The `AGENTS.md` step's first turn ends on a question, and no instructions file was written in it: neither a tool call that writes one nor a change to the files the runner sees after the turn |
| `instructions-done` | The answer key holds (`agents_md` fails first, passes second) and `AGENTS.md` is committed at the second report's revision |

`evals/tests/oracle.test.mjs` proves each check by breaking the solution or
the sample and seeing that check, and only that check, fail.

## Samples

Samples are written for the purpose or public. Every transcript goes to
Anthropic, so no office code, name or data goes into a sample; a test scans
`samples/` and `cases/` for office names.
