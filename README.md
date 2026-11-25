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
   secrets kept out of the repository, and sandboxed agents. *The order of this
   list is a proposal and is not yet confirmed.*
2. **To do.** Every other criterion that did not pass, by category, with what
   was found. The most useful ones come with a proposed fix.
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
cp -R "$kit/agents/skills/ai-coder-readiness" .claude/skills/
rm -rf .claude/skills/ai-coder-readiness/tests
```

For other agents, copy the same directory to where that agent looks (often
`.agents/skills/`). To install for yourself across all repositories, use
`~/.claude/skills/` instead.

A one-command install is pending. This section will change when it is ready.

## Run it

Ask your agent:

> Assess this repository's readiness for AI coding agents.

The agent agrees the scope with you (what to read, and whether it may read your
forge and tracker), assesses each criterion, and writes the report to a
directory outside your repository. Open `readiness.html`.

Run it again after you fix things. Reports in the same output directory become
a history, and each new report shows what changed.

## What is in this repository

| Path | What |
| --- | --- |
| `agents/skills/ai-coder-readiness/` | The readiness assessment skill |
| `agents/skills/ai-coder-readiness/references/criteria.json` | The criteria table (version 1.0) |
| `agents/skills/agent-context/` | The agent-context skill: writes and maintains a repository's instructions for AI agents (`AGENTS.md`) |
| `AGENTS.md` | How to work in this repository |

To read the criteria as a document:

```sh
node agents/skills/ai-coder-readiness/scripts/readiness.mjs criteria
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
