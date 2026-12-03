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

## What is in this repository

| Path | What |
| --- | --- |
| `agents/skills/agent-readiness/` | The readiness assessment skill |
| `agents/skills/agent-readiness/references/criteria.json` | The criteria table (version 1.1) |
| `agents/skills/agent-context/` | The agent-context skill: writes and maintains a repository's instructions for AI agents (`AGENTS.md`) |
| `agents/skills/verify-changes/` | The verify-changes skill: independent review of a change before it merges, test gaps closed, the changed flow exercised, one report |
| `agents/skills/specify-changes/` | The specify-changes skill: a risky change written down as a short specification (OpenSpec, pinned) and approved before any code; a small change gets none |
| `agents/skills/share-skills/` | The share-skills skill: turns a job a team repeats into a skill, tests it in a fresh session and lists it in the team's pack. It writes with Anthropic's `skill-creator`, which `registry/manifest.json` lists as an outside skill |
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
