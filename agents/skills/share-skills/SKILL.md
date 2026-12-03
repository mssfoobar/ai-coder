---
name: share-skills
description: >
  Turns one job a team repeats into a skill that any agent can follow, tests it
  in a fresh session, and lists it in the team's pack so other teams can take
  it. Use it when a team wants to write down how it does a kind of work: a
  release, a new endpoint, a new status, a review routine, or a Claude-only
  command or wiki page to convert. Trigger on "write a skill for how we do
  this", "turn this into a skill", "make a skill from our command", "share this
  with other teams", "add this skill to our pack", "agents keep getting this
  job wrong".
license: Proprietary
metadata:
  version: 0.1.1
  owner: AI Coder maintainers
---

# Share skills

A skill is a folder with a `SKILL.md` that tells an agent how the team does one
kind of work. An agent loads it when the job comes up, by its description, so
the team never has to say the steps again. This skill writes one with the team,
tests it cold, and lists it in the team's pack, the file other teams take
skills from.

`AGENTS.md` gains nothing here. A rule that holds for every task belongs in
`AGENTS.md`; the steps of one kind of job belong in a skill.

## 1. Find the job and what is already written

Pick one job the team repeats and agents get wrong. Before asking anything,
look for what the team already wrote about it, and start from that:

- Claude-only commands (`.claude/commands/`), Cursor or Copilot rules, and
  scripts the job runs.
- Docs, a wiki page or a checklist the team pastes in.
- The last few commits that did this job (`git log`), which show the files it
  touches.

## 2. Ask before writing

Ask the team, in one message, and wait for the answers. Write no file before
them. Ask only what the repository does not already show:

- The steps, in order, and the files each one touches.
- The rules an agent gets wrong or forgets. These are why the skill exists.
- How to tell the job was done right.
- The team's short name, used as the skill's prefix (see below).
- The repository's GitHub address, if the pack needs one and git shows none.

Say what you found in step 1 first, so the team corrects it rather than
repeats it. End the message with the questions, with nothing after them.

## 3. Write the skill

If Anthropic's `skill-creator` skill is installed, follow its "Creating a
skill" part (capture intent, interview, write the `SKILL.md`, the writing
guide). Skip its eval viewer, benchmark loop, description optimiser and
packaging: they need Claude Code and a browser, and the cold test below does
their job here. Without `skill-creator`, write the same thing by hand.

The skill must:

- **Be named for the team and the job:** `<team>-<job>`, lowercase with
  hyphens, such as `parcels-add-status`. A personal skill of the same name hides
  a repository's skill in Claude Code, with no warning; the prefix avoids that.
- **Live where the repository's agents read skills.** For Claude Code that is
  `.claude/skills/<name>/SKILL.md`. Claude Code asks the developer before any
  write under `.claude/`: when you write there, say what the file is. If the
  repository already keeps its skills elsewhere, put it there.
- **Start with front matter:** `name` (the folder's name), a `description` that
  says what the job is and the words a developer would use to ask for it, and
  `metadata.version: 0.1.0`. An agent finds the skill by its description alone.
- **List the steps in order, with each rule beside the step it governs.** Name
  the files. Give an example of any exact format (a changelog line, a commit
  message).
- **End with how to check the job was done right.**
- **Hold no secrets, personal paths, or facts that keep changing** (versions,
  counts, who does what). Point to the file that holds them instead.

## 4. Test it cold

A skill that only works with this conversation behind it does not work. Test
it in a fresh session that knows nothing but the repository and the skill:

1. Make a scratch copy of the committed repository with
   `git worktree add --detach <folder>`, in a folder you may write to that is
   not inside the working tree (ask where if unsure). First commit the skill on
   a new branch, never the main branch, so the copy has it. `--detach` makes no
   branch, so the test's work leaves nothing behind.
2. Start a fresh session there (a subagent with no part of this conversation,
   or a new `claude -p` where that is allowed) with a realistic request for the
   job that names the job but none of its rules.
3. Check its result against every rule the team gave. Where it missed one, the
   skill is unclear: fix the wording, and test again.
4. Remove the scratch copy (`git worktree remove --force <path>`).

Tell the team what you asked, what the session did, and what you changed.

## 5. Add it to the team's pack

The pack is `agents/pack.json` unless the team keeps one elsewhere. Without one,
create it:

```json
{
  "version": 2,
  "name": "<team>",
  "registry": "https://github.com/<owner>/<repo>.git",
  "skills": []
}
```

Add one entry for the skill: `name`, `"kind": "own"`, `path` (its folder, from
the repository's root) and `licence` (the repository's licence, or
`"Proprietary"`). Leave out `source` and `commit`: the pack's own skills are
read at the commit the pack is read at.

If `aikit` (the kit's command-line tool) is installed, commit, then check the
skill as another team will receive it:

```sh
aikit skills bundle --pack agents/pack.json --skill <name> --version v0.1.0 --out <temp folder>
aikit skills reviews --pack agents/pack.json
```

The bundle scans the skill. Fix what a finding shows; never accept a finding
to make it pass. Only a person may accept one, with a reason, in the pack.

## 6. Commit, and say how to pass it on

Commit the pack entry on the skill's branch. Pushing and opening a pull
request wait for the team's yes.

Then tell the team how another team takes it, once the change has merged: an
entry in the other team's pack, pinned to the merge commit.

```json
"uses": [
  { "source": "https://github.com/<owner>/<repo>.git", "commit": "<merge commit>", "path": "agents/pack.json", "skills": ["<name>"] }
]
```

The other team then installs it from the root of its repository, with the
kit's command-line tool; the skill lands in its `.agents/skills`, checked and
scanned, and Claude Code reads it there through the `.claude/skills` link:

```sh
aikit skills install --pack agents/pack.json
```

## Done

- The skill is committed with its pack entry, and a cold session followed it to
  the right result.
- The team has read it and knows how another team takes it: a `uses` entry
  and `aikit skills install --pack`.
