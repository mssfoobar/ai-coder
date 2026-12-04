# AI Coder

AI Coder helps a team build software with AI coding agents. It is for teams
that want to go faster with AI and do not know where to start.

The first part of the kit is here: a **readiness assessment**. Your coding
agent reads your repository against 43 criteria and gives you a to-do list.
The list matters more than the score.

## What you get

A report (`readiness.html`, with Markdown and JSON copies) that shows, in this
order:

1. **Start here.** Seven items to do first: agent instructions (`AGENTS.md`),
   tests that run with one command, CI, one-command setup, independent review,
   secrets kept out of the repository, and sandboxed agents.
2. **To do.** Every other criterion that is not done, by category, with what
   was found or which parts are missing. The most useful ones come with a proposed fix.
3. **Score.** A level from 1 to 5, from the share of criteria that pass.
4. **Every result**, with the evidence for it.

The assessment reads tracked files and git history only. It does not run your
code, install anything or contact a network, unless you allow it to read your
forge (pull requests, branch rules) or your issue tracker.

## Install

You need a coding agent that reads skills (Claude Code first; others are
welcome) and Node.js 22 or later.

This repository is private: you need access to it, and the GitHub CLI (`gh`)
signed in. Copy the skill into the place your agent reads skills from. For Claude Code,
from the root of your repository:

```sh
kit="$(mktemp -d)"
gh repo clone mssfoobar/ai-coder "$kit" -- --depth 1
mkdir -p .claude/skills
cp -R "$kit/agents/skills/agent-readiness" .claude/skills/
```

For other agents, copy the same directory to where that agent looks (often
`.agents/skills/`). To install for yourself across all repositories, use
`~/.claude/skills/` instead.

A one-command install is pending. This section will change when it is ready.

### Where skills live

With the kit's command-line tool (`cli/README.md`), every skill goes in one
folder, `.agents/skills/`, which Codex, Antigravity, Cursor, Gemini CLI,
Copilot and most other agents read. Claude Code reads only `.claude/skills`,
so it gets one link to the whole folder: `.claude/skills -> ../.agents/skills`.
`aikit skills install` writes the skills, the link and its record
(`.agents/aikit-skills.json`), and adds a line to `.gitattributes`; commit
them all. If your skills already sit in
a real `.claude/skills` folder, run `aikit adopt` once to move them. If you
keep your own skills in another folder, such as `agents/skills`, run
`aikit skills sync --own agents/skills`: each gets a link in `.agents/skills`.
`aikit skills sync --check` in CI fails when a link is missing or broken. On
Windows, links need Developer Mode and `git config core.symlinks true`.

## Run it

Ask your agent:

> Assess this repository's readiness for AI coding agents.

The agent agrees the scope with you (what to read, and whether it may read your
forge and tracker), assesses each criterion, and writes the report to a
directory outside your repository. Open `readiness.html`.

Run it again after you fix things. Reports in the same output directory become
a history, and each new report shows what changed.

## Is your project on AI Coder?

A project is on AI Coder when its repository shows six things an agent needs:
instructions for agents, tests that run with one command, a named owner,
secrets kept out, limits on agents, and where a person decides. Ask your
agent:

> Check whether this repository is on AI Coder.

It prints the result and writes `.ai-coder/minimum.json` for you to commit.
"Not yet" gives you a to-do list and blocks nothing. The site's
[On AI Coder page](https://aicoder.agilopshub.com/minimum) explains each item
and how to record an exception honestly. [`REGISTER.md`](REGISTER.md) lists
the projects that have run the check.

## Start a new repository

To try an idea before you have chosen a stack, start an empty repository
with the kit already set up. `aikit init` makes one, and it chooses no
language, framework or platform. It needs git, Node.js 22 or later, the
scanner the kit checks every skill with, and `npx` with the npm registry for
OpenSpec. Keep the clone: `aikit` runs from it.

```sh
kit="$HOME/ai-coder"
gh repo clone mssfoobar/ai-coder "$kit" -- --depth 1
node "$kit/cli/bin/aikit.mjs" init my-idea
```

`my-idea` is the new folder's name. To start another repository later,
update the kit and run it again from the same clone:

```sh
git -C "$HOME/ai-coder" pull
node "$HOME/ai-coder/cli/bin/aikit.mjs" init another-idea
```

It asks what the repository is for, where it will be hosted (GitHub or
none) and who owns it, then writes the files and makes one commit. See
[`cli/README.md`](cli/README.md#starting-a-new-repository) for the files and
the flags.

## Renamed skills

Four of the kit's skills have new names, to match the names
[the site](https://aicoder.agilopshub.com) gives the four stages of its method:

| Old name | New name | Stage |
| --- | --- | --- |
| `agent-context` | `briefing` | 1, Briefing |
| `verify-changes` | `cross-check` | 2, Cross-Check |
| `specify-changes` | `go-no-go` | 3, Go/No-Go |
| `share-skills` | `sops` | 4, SOPs (standard operating procedures) |

Only the names changed; each skill does what it did. The assessment keeps its
name, `agent-readiness`.

Each old name stays in the kit for now as a pointer, a folder holding one
`SKILL.md` that sends the agent to the new skill. A later change to the kit
will remove the pointers, and this section will say when. So change an old
name wherever you wrote it yourself: a line in `AGENTS.md` or `CLAUDE.md`
(`aikit init` wrote two, naming `specify-changes` and `verify-changes`, and
the `specify-changes` set-up wrote one), and your docs. If you keep a pack,
the pack section below says when to change it.

What to run depends on how you installed the skills.

### You copied the skills from a clone

Clone the kit again, delete each old folder, and copy the new one in its
place. For `agent-context` in Claude Code's folder:

```sh
kit="$(mktemp -d)"
gh repo clone mssfoobar/ai-coder "$kit" -- --depth 1
rm -rf .claude/skills/agent-context
cp -R "$kit/agents/skills/briefing" .claude/skills/
```

If you copied the skills somewhere else, such as `.agents/skills/` or
`~/.claude/skills/`, use that folder. With the old folder gone, nothing
answers to the old name, so change it in your own files now.

Don't copy the updated `agent-context` folder over the old one instead:
`cp -R` adds the pointer's `SKILL.md` and leaves the old skill's other files
beside it.

### You install a pack with `aikit skills install --pack`

Update your kit clone, and move your pack's pin on the kit (the `commit` of
its `uses` entry) to a kit commit that has the new names, for example the one
your updated clone is on (`git -C <your kit clone> rev-parse HEAD`). Keep the
old names in the pack for now. The install then turns each old folder into its
pointer and adds the new skill beside it, because each pointer requires its
new skill. Other teams may take the old names from your pack through their own
`uses` entry; while your pack keeps the old names, their next install still
finds them. Change them to the new names when the kit removes the pointers:
an install at a kit commit without them fails while your pack still names
them. Then remove the pointers you installed (see
[Removing a pointer you have installed](#removing-a-pointer-you-have-installed)).

A folder someone edited by hand is refused, by name, and the install writes
nothing. Copy out any edits you want to keep, then pass
`--replace --skill <old name>` to overwrite only that folder, and run the
install again without those flags for the rest. `--replace` alone overwrites
every folder in the run whose content differs.

If you switch the pack to the new names now instead, delete each old folder
and its entry in the install record, or two full skills with the same triggers
stay loaded. The record is `.agents/aikit-skills.json`, or
`~/.claude/aikit-skills.json` if you installed with `--scope user`.

### `aikit init` made your repository

Pull the kit (`git -C "$HOME/ai-coder" pull`), then run this from the
repository's root:

```sh
node "$HOME/ai-coder/cli/bin/aikit.mjs" skills install --pack "$HOME/ai-coder/registry/manifest.json"
```

Edit the two lines in `AGENTS.md` that name `specify-changes` and
`verify-changes`, and commit `.agents` with them. A repository that
`aikit init` makes from now on starts with only the new names. If you later
run the install above in it, the four pointers arrive too, because the kit's
pack still lists them.

### Your site has no internet and uses the open skills CLI

Build and import the new bundle as before, then run every line that
`aikit mirror import` prints. The lines for the old names put the pointers in
place of the old folders.

### Removing a pointer you have installed

Nothing removes a pointer from your repository by itself, even after the kit
drops it: `aikit` never removes a skill. A pointer stays, and its old name
keeps working, until you remove it.

To remove one that `aikit` installed, take its name out of your pack, delete
the folder, and delete its entry under `skills` in the install record. Until
that entry is gone, `aikit skills sync --check` fails. If your pack takes all
the kit's skills, or you install the kit's own pack (as a repository that
`aikit init` made does), the next install brings the pointer back until the
kit drops it, so remove it after that.

To remove one that the open skills CLI installed, run its `remove` command in
a shell with the npm settings from `aikit tool import`, at the version the
import's lines use: `npx skills@<version> remove <old name>`. It removes the
folder and its entry in `skills-lock.json`.

## What is in this repository

| Path | What |
| --- | --- |
| `agents/skills/agent-readiness/` | The readiness assessment skill |
| `agents/skills/agent-readiness/references/criteria.json` | The criteria table (version 1.1) |
| `agents/skills/briefing/` | The briefing skill: writes and maintains a repository's instructions for AI agents (`AGENTS.md`) |
| `agents/skills/cross-check/` | The cross-check skill: independent review of a change before it merges, test gaps closed, the changed flow exercised, one report |
| `agents/skills/go-no-go/` | The go-no-go skill: a risky change written down as a short specification (OpenSpec, pinned) and approved before any code; a small change gets none |
| `agents/skills/sops/` | The sops skill: turns a job a team repeats into a skill, tests it in a fresh session and lists it in the team's pack. It writes with Anthropic's `skill-creator`, which `registry/manifest.json` lists as an outside skill |
| `agents/skills/agent-context/`, `verify-changes/`, `specify-changes/`, `share-skills/` | The four skills' old names, each a one-file pointer to its new name until a later change removes it (see [Renamed skills](#renamed-skills)) |
| `cli/` | AI Kit (`aikit`): starts a new repository with the kit set up, installs packs, and carries skills to a site with no internet |
| `registry/manifest.json` | The skills a bundle may hold, each pinned to a commit |
| `REGISTER.md` | The projects that have run the AI Coder minimum, and what it found |
| `AGENTS.md` | How to work in this repository |

To read the criteria as a document:

```sh
node agents/skills/agent-readiness/scripts/readiness.mjs criteria
```

## AI Kit (`aikit`)

`aikit` is the kit's command-line tool. It bundles skills and carries them,
with the open skills CLI, to a site that has no internet. See
[`cli/README.md`](cli/README.md).

## Develop

```sh
node scripts/run-tests.mjs
```

The tests need Node.js 22 or later and git. Nothing is installed.

## Licence

Proprietary, for internal use by ST Engineering staff only. See
[`LICENSE`](LICENSE).
