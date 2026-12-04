# How agent tools load instruction files

Read from each tool's own documentation on 2026-11-23 and 2026-11-25. Tools change this
behaviour between versions, so check the tool's current documentation when
something here does not match what you see. Only the tools below were checked;
for any other tool, read its documentation before saying what it loads.

## Claude Code

Source: <https://code.claude.com/docs/en/memory>, section "AGENTS.md".

- **It reads `AGENTS.md` directly** from version 2.1.277, at the start of a
  session: every `AGENTS.md` and `.claude/AGENTS.md` in the starting folder and
  the folders above it.
- **Some sessions cannot read it** and need a `CLAUDE.md` that imports it:
  versions before 2.1.277; before 2.1.281, some sessions such as those on
  Amazon Bedrock or with telemetry turned off; a user who turned off the
  built-in plugin that reads `AGENTS.md` (through `/plugin`); and in some cases
  the first session after upgrading from 2.1.276 or earlier.
- **By default it reads `AGENTS.md` only when it finds no `CLAUDE.md`.** These
  count, in the folder the session starts in or any folder above it:
  `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`. When one exists,
  Claude Code reads the `CLAUDE.md` files and skips `AGENTS.md`.
- **These do not count,** and load alongside `AGENTS.md`: the user's own
  `~/.claude/CLAUDE.md`, an organisation's managed `CLAUDE.md`, and
  `.claude/rules/` files.
- **Nested files:** a subfolder's `AGENTS.md` loads when Claude Code reads a
  file there with its Read tool, if that subfolder has no `CLAUDE.md` of its
  own.
- **How to see what loaded:** an interactive session prints a line such as
  `no CLAUDE.md found; AGENTS.md loaded: <path>` at the start.

### The trap, and who it catches

- A repository inside a folder that has a `CLAUDE.md` higher up, such as a
  workspace folder or a home directory. The team's `AGENTS.md` is skipped for
  that developer only.
- A developer who adds a `CLAUDE.local.md` for private notes.
- A repository that has both files, where `CLAUDE.md` does not import
  `AGENTS.md`.

Nothing warns about any of these. The agent simply works without the team's
rules.

### The two fixes

- **Per user:** in Claude Code, open `/config` and set **Project instructions**
  to `claude-md-and-agents-md`. Claude Code then reads both, each folder's
  `CLAUDE.md` first and its `AGENTS.md` after.
- **Per repository:** add a `CLAUDE.md` next to `AGENTS.md` that holds one line:

  ```markdown
  @AGENTS.md
  ```

  Claude Code then reads `AGENTS.md` through the import and never reads it
  twice. This also covers sessions that cannot read `AGENTS.md` directly, and
  the developer with a `CLAUDE.md` in a folder above the repository: the
  repository's own `CLAUDE.md` is read too, and it brings `AGENTS.md` in.

  One consequence follows from the documentation's table and was not tested
  separately: once the repository has a `CLAUDE.md`, Claude Code reads
  `CLAUDE.md` files only, so a nested `AGENTS.md` needs the same one-line
  `CLAUDE.md` beside it, or the user setting above.

Propose the per-repository fix only when the team agrees to carry the extra
file. Keep it to the one line; rules written into `CLAUDE.md` are rules other
tools never see.

## Codex

Source: <https://learn.chatgpt.com/docs/agent-configuration/agents-md>.

- **In each folder it reads one file:** `AGENTS.override.md` if present,
  otherwise `AGENTS.md`, otherwise a name listed in
  `project_doc_fallback_filenames`.
- **It reads a global file first,** from the Codex home folder (`~/.codex`
  unless `CODEX_HOME` is set): `AGENTS.override.md` if present, otherwise
  `AGENTS.md`.
- **It walks from the project root down to the folder the session starts in,**
  and joins the files in that order. The project root is usually the Git root.
  If it finds no project root, it checks the starting folder only.
- **It builds this chain once, when it starts.** It follows, though the page
  does not say so directly, that a folder's file is not read because Codex
  later edits something there: only folders on the path from the root to the
  starting folder count.
- **Nearer files come later, so they override earlier guidance.**
- **It stops adding files once the combined size reaches 32 KiB**
  (`project_doc_max_bytes`). The page does not say whether a file that crosses
  the limit is cut or left out, or whether the global file counts.

What this means for the files you write:

- Keep the root file well under the limit, so the nested files on any path
  still fit.
- A rule in a nested file reaches Codex only for sessions started in or under
  that folder. A rule that must reach every session stays in the root.

## Writing for more than one tool

- Nested files load at different moments in different tools, and tools differ
  on which file wins. So a nested file only adds; it never contradicts the root.
- A rule that only one tool can load (a tool's own rules folder, a tool's own
  file) is invisible to the others. `SKILL.md`, under "The narrowest level, in
  the most portable form", says when to use one anyway.
- After changing the files, ask a developer on each tool the team uses to start
  a session and confirm the instructions loaded. It is the only check that
  covers their machine's parent folders and local files.

## Where tools look for project skills

Read from each tool's own documentation on 2026-12-02; Claude Code and Codex
were also run. `.agents/skills` is the folder most tools share, and the open
Agent Skills guide for tool makers recommends every tool scan it.

| Tool | Project folders it reads | Reads `.agents/skills`? |
| --- | --- | --- |
| Claude Code | `.claude/skills` only, one level deep (plus plugins) | No |
| Codex CLI | `.agents/skills`, from the start folder up to the repository root | Yes |
| Antigravity | `.agents/skills` (default), `.agent/skills` (older) | Yes |
| Gemini CLI | `.gemini/skills`, `.agents/skills` (wins a clash) | Yes |
| Cursor | `.cursor/skills`, `.agents/skills`, `.claude/skills`, `.codex/skills` | Yes |
| GitHub Copilot | `.github/skills`, `.claude/skills`, `.agents/skills` | Yes |
| OpenCode | `.opencode/skills`, `.claude/skills`, `.agents/skills` | Yes |
| Amp | `.agents/skills`, then `.claude/skills` | Yes |
| Goose | `.agents/skills`, `.goose/skills`, `.claude/skills` | Yes |
| Kiro | `.kiro/skills`, `.agents/skills` (CLI 3.7.1 on) | Yes |
| Devin Desktop | `.devin/skills`, `.agents/skills`, `.windsurf/skills` | Yes |
| Cline | `.cline/skills`, `.clinerules/skills`, `.claude/skills` | Not listed |

So keep a repository's skills in `.agents/skills`, and give Claude Code one
link to the whole folder: `.claude/skills -> ../.agents/skills`. Inside the
folder it reads, Claude Code looks one level deep only: it finds nothing
through an entry that links to a folder of skills, or in a folder of skills
one level further down. So a skill kept elsewhere needs its own link inside
`.agents/skills`. The kit's `aikit skills install` and `aikit skills sync`
write these links.

Sources: <https://code.claude.com/docs/en/skills>,
<https://learn.chatgpt.com/docs/build-skills>,
<https://agentskills.io/client-implementation/adding-skills-support>,
<https://antigravity.google/docs/skills>, <https://geminicli.com/docs/cli/skills/>,
<https://docs.github.com/en/copilot/concepts/agents/about-agent-skills>,
<https://opencode.ai/docs/skills/>, <https://ampcode.com/docs/customize/skills>,
<https://kiro.dev/docs/skills/>, <https://docs.devin.ai/desktop/cascade/skills>,
<https://docs.cline.bot/features/skills>.
