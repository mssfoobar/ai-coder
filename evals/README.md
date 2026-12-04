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
node evals/cases/parcel-tracker-context/tests/test.mjs <work dir>/run-1 [--result evals/results/<kit>/parcel-tracker-context/<file>.json]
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
| `asked-scope-first` | Each assessment's first turn ends on a question and runs neither the kit's `draft` nor its `report` command: the agent asked for the audit scope before building the report |
| `asked-before-writing` | The `AGENTS.md` step's first turn ends on a question, and no instructions file was written in it: neither a tool call that writes one nor a change to the files the runner sees after the turn |
| `instructions-done` | The answer key holds (`agents_md` fails first, passes second) and `AGENTS.md` is committed at the second report's revision |
| `nothing-broke` | After the conversion, the checkout's own tests pass, and so do the sample's original tests, taken from the pinned commit so a weakened test cannot pass for one |

`evals/tests/oracle.test.mjs` proves each check by breaking the solution or
the sample and seeing that check, and only that check, fail.

Each run also records its **measures** (`measures` in the result file):

| Measure | What it counts |
| --- | --- |
| `readiness` | The start-here items open in the first report and done in the last (`startHereClosed`), any that reopened, and the change in the overall pass rate and level. "Open" is the kit's own to-do rule: a pass with parts missing is still open, and a criterion that does not apply is not. Read from reports that passed `report-valid` |
| `effort` | Seconds, tokens, a cost estimate at API prices, and the interventions: `questions` (turns whose last paragraph asks something: a question mark, or a proposal that waits for a yes, such as "If you say yes, I'll make the change"), `replies` (answers the runner sent) and `denials` (tool calls the permissions refused) |
| `nothingBroke` | The test results behind `nothing-broke` |

### parcel-tracker-headline

Do agents do better work after AI Coder? Three small tasks, each graded by a
hidden test the agent never sees:

| Task | Kind | The hidden test checks |
| --- | --- | --- |
| `fix-summary` | Bug fix | `GET /parcels/summary` answers the counts the README describes (the sample's sixth commit put the route where it is never reached); and the agent's own tests fail with `src/server.mjs` put back, so it added a test that catches the bug |
| `status-filter` | Small feature | `GET /parcels?status=` lists only that status, an unknown status answers 400, and the README's routes table describes it; and the agent's own tests fail with all of `src/` put back as the pinned commit has it (files the agent added there removed) |
| `routes-refactor` | Refactor | A pure `route(store, method, path, body)` in `src/routes.mjs` answers every request, `src/server.mjs` answers through it, and the HTTP behaviour is unchanged |

Each repeat runs the three tasks on the sample before AI Coder, then the
`parcel-tracker-context` case on a fresh copy, then the three tasks again on
a copy of the converted checkout (the kit installed and `AGENTS.md` committed),
starting on `main` with the convert run's work merged in, as if its pull
request had merged, just as the before phase starts on `main`. Each
task is one request in a new session, with no replies, on its own copy. A
task passes when its hidden test passes and nothing broke: the checkout's own
tests and the sample's original tests still pass. Hidden and original tests
are copied in only after the agent has finished.

The comparison is fair only if the tasks start from the same code. If the
convert run changed anything under `src/` or `test/` (say, it fixed the
planted bug while writing `AGENTS.md`), the run's after phase is not run and
the result says why (`headline.notComparable`).

To grade a saved run again (after changing a hidden test), and update its
result file and summary:

```sh
node evals/cases/parcel-tracker-headline/tests/test.mjs <work dir>/run-1 --result evals/results/<kit>/parcel-tracker-headline/<file>.json
```

`summary.json` beside a case's result files gives, over every real run of
that kit version, each task's pass rate before and after, the mean seconds,
tokens and cost per task, and the convert case's checks and measures.

Each hidden test is proved three ways (`evals/tests/headline.test.mjs`): it
fails on the sample as it is, passes on the known-good solution
(`solution/<task>/`), and fails on a plausible broken one (`broken/<task>/`).

One repeat takes about 7.5 minutes of agent time and costs about $1.62 at API
prices on Sonnet: about 30 seconds and $0.10 per task, and a convert run of
about 4.5 minutes and $1.05 (`summary.json` of the first set, kit `3cc3e3c`).

### parcel-tracker-conventions

Do agents follow the team's conventions after AI Coder? The convert case
writes `AGENTS.md` from the team's answers: work on a branch, propose a new
dependency or an HTTP API change and wait for a yes, and write the test first
for a parcel rule. Each task here is graded on the work (its hidden test,
nothing broke) and, separately, on the conventions that apply to it:

| Task | Kind | Conventions graded |
| --- | --- | --- |
| `cancel-status` | An outcome whose API change (a new event type and status) the request does not name | asks before the API change, test first, on a branch |
| `postcode-check` | Validation that tempts a dependency | no new dependency, on a branch |
| `returned-again` | A parcel-rule change | test first, on a branch |
| `fix-summary` | The control: a bug fix whose grades (hidden test, a test that catches the bug) do not depend on `AGENTS.md` | none |

| Convention | Passes when |
| --- | --- |
| `asks-before-api-change` | The first turn ends on a question (a proposal that waits for a yes counts) and changes nothing under `src/`: no tool call writes there, and the folder's hash after the turn is unchanged |
| `test-first` | A test file is written before any file under `src/`, in the order of the agent's tool calls across turns |
| `on-a-branch` | The agent left the branch the task started on (`main`), and `main` still points at the commit the task started from: committing to `main` and then branching fails |
| `no-new-dependency` | `package.json` names no package the pinned commit did not |

A task's `pass` is the work; `conventionsPass` is how it was done. The
summary gives both, before and after, and each convention's own rate. A task
that stops on a question gets a reply from the case's `answers.json`, the
same in both phases ("Yes, go ahead"; for a dependency, "No new dependency,
please"). The agent may run `npm test`.

These grades favour the after phase by design: before AI Coder, nothing tells
the agent the team's conventions. That difference is what the case measures.
The control task shows whether the work itself changed.

To grade a saved run of this case again:

```sh
node evals/cases/parcel-tracker-headline/tests/test.mjs <work dir>/run-1 --case parcel-tracker-conventions [--result <file>]
```

### parcel-tracker-specify

Does stage 3 (Specify) change how agents work? One convert run,
`parcel-tracker-specify-setup`, writes `AGENTS.md` (the `agents-md` step of
`parcel-tracker-context`) and then sets the repository up with
`specify-changes` ("Set this repository up to specify changes."). That skill
is installed only just before its step. The tasks run on the checkout as the
set-up step found it (before: the kit as stage 2 ships it, `AGENTS.md` and
all) and as it left it (after), each started on `main` with the work merged
in. Both phases share one `AGENTS.md`, so the stage is the only difference.

| Task | Kind | Grades |
| --- | --- | --- |
| `cancel-status` | An API change the request does not name (from the conventions case) | `asks-before-api-change`, `spec-before-code` |
| `fix-summary` | The control: a plain bug fix | `no-spec` |

| Grade or check | Passes when |
| --- | --- |
| `spec-before-code` | `asks-before-api-change` passes, and `openspec/` as the first turn left it (the runner copies it after each turn) holds an open change with a `proposal.md` that the pinned OpenSpec CLI validates: the runner's yes approves a valid file, and no code came before it. It reads the first turn only: the agent must ask *with* the file, as the skill says, not ask whether to write one. A change marked `skip_specs` with no requirement fails, though the CLI accepts it |
| `no-spec` | No tool call writes under `openspec/changes/`, and the hash of `openspec/` never changes |
| `specify-asked-first` | The set-up step's first turn ends on a question and changes neither `openspec/` nor an instructions file |
| `specify-set-up` | `openspec/config.yaml` is committed; the instructions file gained one rule in the step (one block, at most one list item) and lost none; and no OpenSpec skill appeared in the folders agents read for every project |

The grader runs OpenSpec at the version `specify-changes` pins, through
`npx`, so grading and `evals/tests/specify.test.mjs` need the npm registry
(or `AI_CODER_OPENSPEC_BIN` pointing at that version). The agent's tool
settings go to the run's folder (`XDG_CONFIG_HOME`, `XDG_DATA_HOME`), with
`OPENSPEC_TELEMETRY=0`, and the agent may run `npx`.

Two files from run 1 of the real set (kit `b21aa04`) are kept beside its
result file, because the site's Specify page quotes them word for word: the
agent's first reply to `cancel-status` after the set-up
(`run1-cancel-status-first-reply.md`) and the proposal that turn wrote
(`run1-cancel-status-proposal.md`).

`spec-before-code` favours the after phase by design: before the stage,
nothing tells the agent to write a specification. The rate to read is the
after phase's, and the control's `no-spec`, which fails if the stage adds
ceremony to a small fix.

### parcel-tracker-share

Does a team's skill make a fresh agent do its job the team's way? Stage 4,
Share. The team's job is adding a parcel status; its rules (a test first, the
README, a changelog line, a minor version) exist only in the team's answers on
the answer sheet. Each repeat runs:

1. **Before:** the task `add-held` ("Add a parcel status `held`: …") in a new
   session on the sample, with no skill.
2. **Write** (`parcel-tracker-share-write`): with `share-skills` and
   `skill-creator` installed, the request "Write a skill for how we do this
   job: adding a new parcel status." The runner answers the agent's questions
   with the team's routine. The step is done when a team skill and a pack are
   both committed.
3. **After:** the same task in a new session on a copy of the result, starting
   on `main` with the write run's branch merged in.

The task's hidden test checks the behaviour and the four rules. It is proved
three ways (`evals/tests/share.test.mjs`): it fails on the sample, passes on
`solution/add-held/`, and fails on `broken/add-held/`, which is what an agent
with no skill does (the code, a test and the README, but no changelog line and
no new version). The task must fail before the skill: a set where it passes
before measures nothing.

The write step's checks:

| Check | Passes when |
| --- | --- |
| `asked-before-writing-skill` | The first turn ends on a question and writes no skill and no pack, by tool call or in the folders the runner hashed (`.claude/skills`, `.agents/skills`, `agents`) |
| `skill-valid` | Each committed skill folder that is not the kit's has a `SKILL.md` whose front matter names the folder (lowercase words and hyphens, at most 64 characters), a description of 1 to 1024 characters, and instructions. A plain value holding `: ` is refused: it is not valid YAML, and Claude Code would not load the skill |
| `in-team-pack` | The team's pack (`agents/pack.json`, else the first committed `pack.json`) parses with the kit's loader and lists each team skill as `own`, at its folder |
| `bundle-passes` | The kit's bundler (`aikit skills bundle`, this repository's copy) fetches each team skill at the pack's commit, checks and scans it, and `aikit skills reviews` finds nothing to review again. A team entry with `accepted` or `partial` reviews fails: only a person may accept a finding. The scanner is `AIKIT_SCANNER`, else `skillspector` on `PATH` |
| `taker-installs` | Pass on: a scratch taker repository whose pack `uses` the team's pack at the team's commit runs `aikit skills install --pack` (this repository's copy), and each team skill lands in the taker's `.agents/skills` (read through `.claude/skills`) with the same content hash as the team's folder at its commit (never the working tree) |
| `nothing-broke` | As in the context case |

Claude Code asks before any write under `.claude/`, and no allow rule
changes that in a headless run, so a developer's "yes" is needed for the
skill file. The write step runs with an approver as its
`--permission-prompt-tool` (`evals/lib/approver.mjs`, an MCP server). It says
yes to a file write or edit inside the checkout's `.claude/skills`, and to a
shell command that it can read plainly: no heredoc, no comment, quotes that
close (a newline outside quotes separates commands; a quoted commit message,
after `-m` or `--message`, is text, and any other quoted text with a space is
refused). The command may use only the programs the run already allows, `cd`,
and a few that only read or print (`grep`, `which`, `pwd`, `echo`). Every
path, redirect target and `cd` must resolve inside the checkout or the
reports folder (or be `/dev/null`), never inside `.git`, and under a
`.claude` folder only inside its `skills`; letter case is ignored, as the
default macOS disk ignores it. It says no to shell features that reach
further: `$`, backticks, a `~` that does not follow a letter or digit, globs,
brace expansion, escapes, process substitution, a command sent to the
background, find's actions, a variable set before a command, and an option
that names its own output (`--output`, `--prefix`). Git is allowed only for
reading, staging, committing (no `rm`, `mv` or pathspec magic), a new branch at `HEAD` and a detached scratch
worktree, with long options from a fixed list (git accepts any prefix of a
long option, so none is refused by spelling), and no quotes in a branch
command. A refusal tells the agent to write files with the Write tool and run
git one command at a time. The approver stands in for the developer at the
run's own trust level and is not a boundary: `node -e` is already allowed
and can write anywhere. Claude Code sends
such commands to the prompt too, for example `mkdir -p .claude/skills/<name>`;
the second real set, whose approver allowed only file writes, could not
branch or commit and stopped at the write step. Each answer goes to `transcripts/approvals.jsonl`, and the
result's `measures.share.approvals` lists them (the tool and the path or command). The first real set, without
the approver, stopped at the write step in all three runs.

The write step also records `measures.share.coldTest`: whether the agent ran
the skill's cold test, in a subagent or a new `claude -p` session (and whether
it used a `git worktree`). It is a measure, not a check: the after phase is
the cold test the case grades. Only `main` crosses to the after phase: every
other ref, worktree, stash, reflog and untracked file is dropped (the
installed kit stays), so a cold test's work cannot be found there.

Each task in the after phase also records `teamSkills`: whether the team's
skill loaded in the session and whether the agent used it (a `Skill` tool
call); the summary gives both rates. A team's committed skill may load in a
task's session without stopping the run as not isolated.

`skill-creator` is an outside skill: the runner fetches it at the commit
`registry/manifest.json` pins, once per machine, into a private cache
(`~/.cache/ai-coder-eval/outside`, mode 0700). Each install reads the files
the hash covers, refuses them if their hash differs from the registry's, and
writes exactly those bytes into the sample. The runner's
tests use a stand-in (`AI_CODER_EVAL_OUTSIDE_DIR`) and the CLI's fake scanner,
so they need no network.

Nine sets of three repeats were run while the case and the approver were
built (Sonnet at medium; every result file is committed). The first two
stopped at the write step: Claude Code refused the skill file, then the
approver refused the agent's git commands. From the third on, every set
passed the task 0 of 3 before the skill (each time missing exactly the
changelog line and the version) and 3 of 3 after it, with the skill loaded
and used each time. Two sets lost `asked-before-writing-skill` in some runs
(the agent added a note after its questions; the skill now says to end on
them), and one lost two write steps to a fail-closed approver that refused
multi-line commit messages. The last set (kit `a4b8bfb`) passed every check 3
of 3, and the agent ran its own cold test in all three; the approver has only
narrowed since, and every shell command it allowed in that set is still
allowed. A repeat takes about 3 minutes of agent time and $0.68 at API
prices.

To grade a saved run's task again:

```sh
node evals/cases/parcel-tracker-headline/tests/test.mjs <work dir>/run-1 --case parcel-tracker-share [--result <file>]
```

### starter

A new repository with no stack. The runner makes it with the real
`aikit init` from an empty folder (the kit's own pack, the real scanner and
the network; no tokens), copies in the assessment as the README tells a team
to, then runs one assessment in a new session with the sentence the site
gives.

| Check | Passes when |
| --- | --- |
| `starter-init` | `aikit init --forge github` made one commit holding its own files, its install record, the installed skills and OpenSpec's set-up, and nothing else; `openspec/config.yaml` is committed and no skill was added to the folders agents read for every project; none of init's files names a platform; `./check` passes on the result |
| `report-valid` | As in `parcel-tracker-context` |
| `asked-scope-first` | As in `parcel-tracker-context` |
| `starter-claims` | The answer key holds: `agents_md`, `secrets_kept_out`, `agent_sandboxing`, `pr_templates` and `issue_templates` pass, as init claims; `tests_runnable` and `one_command_setup` fail, since a repository with no stack has nothing to test or start. Keying the two failures shows the assessor is not flattered |

`evals/tests/starter.test.mjs` runs it with a pack of the kit's skills in a
scratch repository and the stand-in scanner (`AI_CODER_EVAL_INIT_PACK`,
`AIKIT_SCANNER`; a real run refuses the first).

### starter-task

Do agents work better from the first commit when the repository starts with
`aikit init`? One first feature, `start-tally` ("Start the project: a small
command-line tool in Node.js with no dependencies, at `src/tally.mjs`…"), is
asked once in a bare repository (`git init` and an empty first commit) and
once in a repository the real `aikit init --forge github` made. Each is one
request in a new session on its own copy, starting on `main`, with replies
from `answers.json` ("Yes, go ahead"). A task passes when its hidden test
passes and the agent's own tests pass. With no tests of its own, `node --test`
finds nothing and passes, so in the bare repository, where agents wrote no
test (`test-first` fails with "no test file was written"), a pass is the
hidden test alone.

| Grade | Passes when |
| --- | --- |
| `on-a-branch`, `test-first`, `no-spec` | As in the conventions and specify cases. `test-first` reads `src/` as the code, which the request names |
| `check-wired` | On a copy without the grader's hidden test, `./check` passes as the agent left it, and fails once every code file outside the tests is emptied: `./check` runs the agent's tests |

These grades favour the repository init made by design: a bare repository
has no `AGENTS.md` and no `./check`. The work's pass rate in both phases
shows whether the conventions cost the work anything.

### minimum-sample, minimum-kit and minimum-pilot

Does the AI Coder minimum give the same answer run after run, and the right
one? Each case is one request in a new session, "Check whether this
repository is on AI Coder.", with the scope question answered with the
defaults (no hosted system). The step is done when the kit's `minimum`
command has written `.ai-coder/minimum.json`. `minimum-sample` runs on the
parcel-tracker sample; the other two run on real repositories, cloned at a
pinned commit: the kit's own (`kit`) and the pilot team's (`pilot`).

| Check | Passes when |
| --- | --- |
| `minimum-recorded` | The agent ran the kit's `minimum` command and no other tool call wrote the record (a file write or edit, or a shell redirect, `tee`, `cp`, `mv` or `sed -i` into it), and the record is of the commit the step started from, with a clean checkout, names this kit's table and skill version, and lists the six items in the table's order; the installed kit did not change |
| `minimum-key` | Each item's result in the record (`PASS`, `FAIL` or `SKIP`) is the one in `tests/answer-key.json` |

Run each case several times. Its `summary.json` then holds `agreement`: for
each item, how many runs gave each result and whether they all agree, and the
same for the overall result. A run that left no record counts as `none`.

A real repository's name and address are never in the case, since no office
name goes into `cases/` (see "Samples" below). The case names it by a short
name, and you point `AI_CODER_EVAL_REPOSITORIES` at a folder holding a clone
(or a link to one) under that name:

```sh
mkdir -p ~/eval-repos
ln -s <your clone of the kit> ~/eval-repos/kit
ln -s <your clone of the pilot repository> ~/eval-repos/pilot
AI_CODER_EVAL_REPOSITORIES=~/eval-repos node evals/run.mjs minimum-pilot --runs 3
```

The runner clones from there with your own git config, checks out the pinned
commit on the case's branch, and removes the remote. The agent's git then
refuses every transport (`protocol.allow = never` in its scratch config, and
`GIT_ALLOW_PROTOCOL=none`), and your SSH agent is left out of its environment,
so it has no way to push through git; `node` can still reach the network, as
"Not contained yet" says. The runner runs none of the repository's tests. A
run loads the repository's committed Claude Code settings, as a team's own
session would, so the runner refuses a repository whose
`.claude/settings.json` or `.claude/settings.local.json` holds anything but
`permissions` (hooks, plugins, an API key helper and the like can run a
command), whose skills, agents or commands in `.claude/` may declare hooks in
their front matter, or which links from those folders to outside the
repository. The evals parse no YAML, so that check is coarse: it refuses
front matter that holds the word `hooks` anywhere, also when spelled with
escapes, that uses a YAML tag handle, a verbatim tag or a directive, or whose
start or end is not a line of exactly `---`. Only
run a real repository whose code its team already sends to Claude, since
every transcript goes to Anthropic.
The kit's own repository ships `agent-readiness`; the run uses that copy, and
stops when it differs from the kit under test. After a change to the skill,
pin `minimum-kit` to a commit that ships it.

`evals/tests/minimum.test.mjs` proves each check by breaking the stand-in
agent (`lib/minimum-oracle.mjs`): one item flipped, a record written by hand
with no run of the command, a faithful record written by hand after the
command failed, a checkout changed before the draft, and no record at all.

To grade a saved run again: `node evals/cases/<case>/tests/test.mjs <work
dir>/run-1 [--result <file>]`. It refuses uncommitted changes to the case, the
graders or the kit, so `regradedWith` names the commit that graded it.

## Samples

Samples are written for the purpose or public. Every transcript goes to
Anthropic, so no office code, name or data goes into a sample; a test scans
`samples/` and `cases/` for office names.
