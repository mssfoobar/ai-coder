# AI Kit (`aikit`)

`aikit` carries skills to a site that has no internet (an air-gapped site). On
a connected machine it builds a skills bundle and a tool file. Someone carries
both files across. At the site it puts the skills in the site's own git server,
and developers install them with the open skills CLI (`npx skills`), which
reads them from there.

It needs Node.js 22 or later and git. Nothing else is installed. During
development, run it as `node cli/bin/aikit.mjs`.

## On the connected machine

1. **Bundle the skills.**

   ```sh
   aikit skills bundle --manifest registry/manifest.json --version v0.1.0 --out out/
   ```

   This reads the manifest, fetches each skill at its pinned commit, checks its
   hash, scans it with SkillSpector and writes `out/skills-v0.1.0.tar`. Add
   `--skill <name>` (more than once if you like) to bundle only some skills.
   The scanner must be installed at the pinned version; set `AIKIT_SCANNER` to
   its path if it is not on `PATH`.

2. **Pack the open skills CLI, once per CLI version.**

   ```sh
   aikit tool pack --out out/
   ```

   This writes `out/skills-tool-1.9.0.tar`: the npm cache that `npx` needs to
   run the pinned open skills CLI with no network. It is about 3 MB. You need a
   new one only when `aikit` moves to another version of the open skills CLI;
   the file name says which version it holds. `aikit` checks that the cache
   holds the CLI's tarball with the npm integrity pinned in its source, that
   the cached package metadata leads `npx` to that tarball, and that every
   cached file matches its digest. Nothing yet pins the CLI's dependencies or
   signs a bundle, so carry both files the way you would carry any software.

Carry both files to the site.

## At the site

1. **Import the tool file into an npm cache folder**, once per CLI version:

   ```sh
   aikit tool import skills-tool-1.9.0.tar --to ~/.aikit/npm-cache
   ```

   It prints the npm settings to use, for example
   `export npm_config_cache=/home/me/.aikit/npm-cache`,
   `export npm_config_offline=true` and
   `export npm_config_registry=https://registry.npmjs.org/`. npm finds the
   cache only under the registry it was filled from, so keep that setting even
   where the site's `.npmrc` names another registry.
   Importing the same version again changes nothing. It runs the same checks as
   `tool pack` before it writes anything.

2. **Import the bundle into the site's git server:**

   ```sh
   aikit mirror import skills-v0.1.0.tar --to <git address of the site's repository>
   ```

   It checks the bundle, pushes its tag, and prints a `git config` line that
   points the registry's address at the site's server, then one install line
   per skill.

3. **Install.** In a shell with the npm settings from step 1, run the
   `git config` line once per developer machine, then the install lines in the
   order printed.

## Installing a pack on a connected machine

```sh
aikit skills install --pack <pack file> [--scope project|user] [--dir <project folder>] [--skill <name>]... [--replace]
```

This puts a pack's skills where Claude Code reads them, after the same checks a
bundle makes. It resolves the pack's `uses`, then, for every skill:

- fetches it at its pin and checks its name, and its hash when the pack records one;
- checks each reviewed file (`accepted` and `partial`) still has the `fileHash`
  it was reviewed at: a changed or missing file is a stale review;
- scans it with the pinned scanner: a hit or a partly read file that no entry
  covers is unreviewed.

One failure stops the install before anything is written. The scanner must be
installed, as for `skills bundle`. A skill whose pack records no `hash` is
installed on its commit pin and the checks above.

The scope picks the folder: `project` (the default) is `<dir>/.agents/skills`,
where `--dir` defaults to the current folder; `user` is `~/.claude/skills`, or
`$CLAUDE_CONFIG_DIR/skills` when that is set. Each skill is copied as its own
folder, holding exactly the files its hash covers. `--skill` installs only the
named skills and the skills they require.

In a project, `.agents/skills` is the one folder every agent tool reads. Codex,
Antigravity, Cursor, Gemini CLI, Copilot and most others read it already.
Claude Code does not, so the install also makes one link,
`.claude/skills -> ../.agents/skills`, and refuses to run when something else
is at `.claude/skills`. It adds `.agents/skills/** -text` to `.gitattributes`,
so git never changes the line endings of an installed file. Commit the folder,
the link and the record: a fresh clone or worktree then has every skill with
no install step. On Windows, git checks the link out as a link only with
Developer Mode on and `git config core.symlinks true`.

`.agents/aikit-skills.json` records each installed skill's hash, pin and
pack, updated as each skill is put in place. A record left in the old place,
`.claude/aikit-skills.json`, is read and moved there. A second run with the same pack
changes nothing. With a new pin, a folder is replaced only when `aikit`
installed it from the same source and path, nobody has changed it since, and
it holds nothing the skill hash leaves out (a link, `.git`, `__pycache__`,
`__pypackages__` or `metadata.json`), because replacing deletes the old folder.
Any other folder of the same name is refused, naming it: move it away or pass
`--replace`. A link or a file in a skill's place is always refused. A skill
dropped from the pack stays installed: remove its folder by hand. Two installs
into the same folder at once are not supported.

`install` copies the files itself; it does not run the open skills CLI, so it
writes no `skills-lock.json`. At an air-gapped site, use the install lines that
`aikit mirror import` prints.

## Keeping the skills folder in order

```sh
aikit skills sync [--dir <project folder>] [--own <folder>] [--check]
```

Some projects keep their own skills outside `.agents/skills`, because they
publish them from another folder (for example `agents/skills`). `--own` names
that folder once; the record keeps it. Sync then puts one relative link in
`.agents/skills` for each skill there, and removes any other link into that
folder (a skill that is gone, or a second name for one).
It refuses a name that an installed skill already has. A team that writes its
skills straight into `.agents/skills` needs none of this.

Sync also makes each tool's link and the `.gitattributes` line, and moves a
record left in `.claude`. It needs no network and runs no scanner; a second
run changes nothing. `skills install` does the same after it copies.

`--check` writes nothing. It lists what sync would change, any link that
leads nowhere or was checked out as a text file, and any installed skill that
is missing or differs from its record, then exits 1. Run it in CI:

```yaml
- run: node <kit>/cli/bin/aikit.mjs skills sync --check
```

## Moving an existing project to the shared folder

```sh
aikit adopt [--dir <project folder>] [--own <folder>]
```

A project made before the shared folder keeps its skills in a real
`.claude/skills` folder, and `skills install` refuses to run there. `adopt`
moves each skill folder from it into `.agents/skills` and leaves the one link
in its place. A link in it that points into `.agents/skills` (OpenSpec makes
one per skill) is dropped, because its skill is already there. Another link
keeps pointing at its skill. A folder that `.agents/skills` already holds
byte for byte is dropped too. A folder that differs from its twin, or a link
out of the project, stops it before anything moves.

When `.claude/skills` is a link to a folder of the project's own skills (such
as `../agents/skills`), that folder becomes the `--own` folder, and each skill
in it gets its link. Then `adopt` syncs, as above. It commits nothing: it
prints the one command that commits `.agents`, `.claude` and
`.gitattributes` as one change. A second run does nothing.

## Starting a new repository

```sh
aikit init <folder> [--purpose "<one sentence>"] [--forge github|none] [--owner "<who, and how to reach them>"] [--yes] [--no-openspec] [--pack <file>]
```

This makes a new git repository on `main` with the kit set up and no
language, framework or platform chosen. The folder must be new or empty (a
`.git` with no commit is fine); for a repository that already exists, assess
it with the `agent-readiness` skill instead. A `.git` that was already there
may hold only what a new repository holds: your name and email, a remote, a
branch name. Any other git setting in it is refused by name, because a setting
there can name a program for git to run. So is a hook that is not one of
git's samples, so is any staged file, and so is any commit on any branch.

On a terminal it asks what no flag gave, in this order: what the repository
is for (required), where it will be hosted (`github` or `none`, default
`github`), and who owns it (Enter skips). With `--yes`, or off a terminal, it
asks nothing, and a missing `--purpose` is a usage error.

It installs the kit's pack (`registry/manifest.json`, or `--pack`) exactly as
`skills install` does, with the same checks, so the scanner must be installed.
It leaves out the pointers kept at renamed skills' old names (a skill whose
`SKILL.md` has `metadata.renamed-to`; see the root README's "Renamed skills"):
they are there for repositories that already have the old names, and a new
repository has none.
Then it writes these files from `cli/templates/init/`:

| File | What it is for |
| --- | --- |
| `AGENTS.md` | How agents and people work here. Its first two rules are read from the installed `briefing` and `go-no-go` skills, never retyped |
| `CLAUDE.md` | One line, `@AGENTS.md`, so Claude Code reads `AGENTS.md` too |
| `README.md` | The name, the purpose, the owner, where the templates are, and what to do next |
| `.gitignore` | Keeps `.env` files and personal agent settings out of commits |
| `check` | The one command that checks the repository. Today it refuses files over 1 MB; add your test command to it when you choose a stack |
| `.claude/settings.json` | Claude Code may not read a `.env` file at any depth under the folder a session starts in (the repository's root, normally; `.env.example` included), and asks before `git push` |
| Pull-request template | What changed, why, how it was checked, what was not. `.github/pull_request_template.md`, or `docs/pull-request-template.md` with `--forge none` |
| Work-item template | Who asked, the outcome, how we will know it is done. `.github/ISSUE_TEMPLATE/work-item.md`, or `docs/work-item-template.md` |
| `.github/workflows/check.yml` and `.github/dependabot.yml` | GitHub only: CI runs `./check` on every pull request and on `main`, with its action pinned by commit, and Dependabot keeps that pin current. With `--forge none`, point your own CI at `./check` |

Then it runs OpenSpec's set-up exactly as the installed `go-no-go`
skill gives it, at the version that skill pins. OpenSpec records the project
in your OpenSpec data folder; usage counts are off for init's own run
(`OPENSPEC_TELEMETRY=0`), and whether they stay off is the team's call.
`--no-openspec` skips it, for a machine with no npm registry; the
`go-no-go` skill sets it up later. `AIKIT_NPX` names another `npx`.

It ends with one commit made with your own git identity. With none set, the
files stay staged and it says so. When a step before the commit fails, it
removes what it added.

## The manifest

`registry/manifest.json` lists the skills a bundle may hold. Each entry pins one
skill to a commit:

| Field | What |
| --- | --- |
| `name` | the skill's name; it must match the `name` in its `SKILL.md` |
| `kind` | `own` (this pack's team) or `outside` (from another organisation) |
| `source`, `commit`, `path` | where the skill is: a git address, a full commit id and the folder in that repository, or `.` for the repository's root (then `files` is required). An `own` skill may leave out both `source` and `commit`: it is then the pack's own repository at the commit the pack is read at (for a local file, `HEAD`, and a folder that differs from `HEAD` is refused). A skill at the root may not leave them out. |
| `files` | only with `path` `.`: the files the skill takes from its repository's root, such as `["SKILL.md", "LICENSE"]`. It must list `SKILL.md`. Each is a path inside the repository, listed once; no two may differ only in letter case or Unicode form, in the file's name or a folder's, no part may be `.git` in any letter case or in a spelling some disk reads as `.git`, and none may be a file the skill hash never covers (`metadata.json`, or a file under `.git`, `__pycache__` or `__pypackages__`). Each must be a regular file at the commit, not a link or a submodule. Its bytes come from the commit itself, never a checkout, so a disk that ignores case or a `.gitattributes` conversion cannot change them. Only these files are hashed, scanned, bundled and installed. |
| `licence` | the skill's licence. For our own skills it is the `LICENSE` file at the root of this repository: proprietary, for ST Engineering staff only. The bundle carries the licence file it finds beside the skill or at its repository's root. A skill at the root has only its listed files, so an `outside` one must list its licence file in `files`. |
| `hash` | the skill's content hash, as the open skills CLI computes it; `--write-hashes` fills an empty one |
| `requires` | optional: the names of other skills in the manifest that this skill needs. The bundler pulls them in and puts each skill after the skills it requires. A required skill the manifest does not list, or a chain of `requires` that comes back to where it started, stops the bundle with a message naming the skills. |

## Packs

A pack is a manifest with three optional keys more. `registry/manifest.json` is
the kit's own pack. The loader is strict: a key it does not know is an error.

| Key | What |
| --- | --- |
| `name` | a short name, used in messages and in the bundle's file name (`<name>-<version>.tar`), so two packs can share an output folder |
| `uses` | other packs to take skills from: each entry has `source`, a full `commit` and the `path` of the pack file, and `skills`, the names to take (left out: all). Each named skill brings what it `requires`. Used packs may use others; a pack that comes back into its own chain is refused. Only skills cross: a used pack's `prerequisites` never do. `skills` may be empty when `uses` is not. |
| `prerequisites` | the tools the project needs: `name`, `command` (a bare program name), `args` (exactly one of `--version`, `-version`, `version`, `-V`, `-v`), `minVersion`, and optional `install` text; or `name` and `anyOf`, a list of such tools of which one must be ready |

### Format versions

`version` is the format's version, not the pack's: a pack's own version is the
commit it is read at. Version 1 is the format as packs first shipped. Version 2
adds three keys:

| Key | What |
| --- | --- |
| `skills[].accepted` | scanner hits a person reviewed and accepted as correct: each entry has `rule` (the scanner's rule id, such as `PE3`), `file` (inside the skill folder), optional `message` (text the hit must contain), `reason` (why the hit is correct as written, so a reviewer can check it against the file) and `fileHash` (the file's hash as reviewed) |
| `skills[].partial` | files the scanner could read only in part, each reviewed by a person: `file` (inside the skill folder), `code` (the scanner's reason code, such as `static_parse_limit` or `opaque_content`), `reason` (why the file is safe as written) and `fileHash` (the file's hash as reviewed) |
| `prerequisites[].versionPattern` | for a tool whose first number is not its own: literal text, then one of `(\d+\.\d+\.\d+)`, `(\d+\.\d+(?:\.\d+)?)` or `(\d+\.\d+)`. Write a backslash before a character a regular expression treats specially. govulncheck prints Go's version first, so `govulncheck@v(\d+\.\d+\.\d+)`. Nothing else is allowed, so a pattern cannot keep `check` busy |

Version 3 adds one key:

| Key | What |
| --- | --- |
| `skills[].files` | the files a skill at its repository's root (`path` `.`) takes. The root of such a repository often holds files that are not the skill, such as a README, plugin manifests, workflows and scripts; without the list, all of them would be hashed, scanned and installed. |

A file of an earlier version that uses a later key is refused, naming the key
and the version it needs. Each version allows every key of the versions before
it. A bundle's snapshot is version 3 only when it holds a skill with `files`,
so any other bundle still imports with an older `aikit`. Raise the format
version with any change that a reader of the older format would get wrong.

### A review covers the bytes reviewed

Each `accepted` and `partial` entry records `fileHash`, the SHA-256 of its file
as the person reviewed it: the raw bytes the bundle copies, so a change of line
endings alone also needs a new review. Before it scans a skill, the bundler checks every entry: a file whose
hash differs, or that is gone, stops the bundle, naming the entry. Without this,
a later change to the file would pass under the old approval.

To record or refresh a hash, after reading the file:

- `aikit hash <skill folder> --files` prints every file's hash
  (`fileHashes`, by path in the skill). It hashes the folder it is given, so on
  a checkout of a skill at its repository's root it covers the whole root, and
  the skill's `hash` it prints is not the pack's: take that from
  `--write-hashes`. Take a root skill's file hashes from `aikit skills reviews`
  too, because the bundler reads the commit's own bytes and a checkout may have
  converted them;
- `aikit skills reviews --pack <file> [--json]` fetches each skill at its pin
  and lists every entry as `ok`, `changed` or `missing`, with the file's current
  hash. It exits 1 while any entry needs a new review.

Neither command writes the pack: a person reads the file again and copies the
new hash in. Take the hash from `aikit skills reviews`, which reads the file as
the bundler will fetch it: a local checkout can hold different line endings
(git's `core.autocrlf`, or a `.gitattributes` `text` rule on Windows) and so a
different hash. For a first review, record any 64-character placeholder and copy
the current hash from the `changed` line.

An entry is also refused when another file in the skill differs from its file
only in letter case: the scanner matches files without regard to case, so the
review would cover both. A hit in `metadata.json` or under `.git`,
`__pycache__` or `__pypackages__` cannot be accepted, because the skill hash
never covers those files.

### Partly read files

By default the bundler runs the scanner with `--fail-on-incomplete`, so a skill
with a file the scanner could read only in part fails, whatever its score. A
skill with a `partial` list is scanned without that flag, and the bundler checks
the report itself:

- every file the scanner read only in part (each exception other than a missing
  reference) must be named by an entry with the same file and reason code;
- every entry must name such a file: one that names nothing is stale or wrong;
- every analyzer the scanner reports as degraded must be listed on a named
  file's exception; a limitation no named exception lists fails the skill (an
  image's exception lists every pattern analyzer, so naming one image explains
  them all);
- the scanner's own counts of files read in part or not at all may not exceed
  the files named;
- an analysis the scanner could not finish, an exception that is fatal or not
  partial, and one about the scanner's own rule set all fail the skill.

Most entries today are `static_parse_limit`: SkillSpector 2.13.7 reads
JavaScript and TypeScript template literals, Python f-strings and some XML as
shell text it cannot parse, so it leaves the file partly read. This is the known
upstream issue [NVIDIA/SkillSpector#1165](https://github.com/NVIDIA/SkillSpector/issues/1165)
(see also #884 and #694). Fixes are queued upstream for 2.14.0, which is not yet
released. When the bundler's pinned scanner moves to 2.14.0, re-scan each skill
and remove the entries that no longer match: the bundler refuses a stale entry,
so the list must shrink then.

Not every reason code means a file was read only in part. `reference_unresolved`
means a link in the named file matched more than one bundled file: name the file
that holds the link (often `SKILL.md`), and prefer qualifying the link instead.

A named partial file does not change the score: a skill over the line still
fails. The snapshot records the analysis status and how many reviewed partial
files the skill has (`scan.analysis`, `scan.partialFiles`). Like `accepted`, the
list travels with the skill.

### Accepted hits

The bundler hands a skill's `accepted` list to the scanner as its baseline:
matching hits are dropped before the scanner scores the skill. The list travels
with the skill, so a used pack's accepted hits apply to its skills wherever they
are bundled. An entry that matches no hit stops the bundle: it is stale or
wrong, and would hide a later hit nobody reviewed. An entry with no `message`
covers every hit of its rule in its file, later ones included: give a `message`
when only some hits were reviewed. The snapshot records how many entries
matched and how many hits they dropped (`scan.accepted`, `scan.acceptedHits`).
The scanner matches files and text without regard to case and applies the first
matching entry only, so entries on one rule and file may not overlap. Accepting a hit does not make an incomplete analysis pass: a
skill the scanner could not fully read still fails.

`aikit skills bundle --pack <file>` resolves `uses` before bundling. The
snapshot in the bundle records, for each skill, the pack it came from, and
carries the root pack's `prerequisites`.

`aikit check --pack <file> [--json]` runs the root pack's tools, each by its
bare name with its `args`, no shell, from an empty folder, 5 seconds each, and
reads the first `N.N` or `N.N.N` in its output, or the tool's `versionPattern`. It prints what needs doing, with the next step, or
every row with `--json`; it exits 1 when anything needs doing. It never reads
`uses` and never runs the `install` text.

## Git, and folders you did not make

A folder that reaches you whole, with its `.git` inside (a zip, a copied
folder, a shared drive), brings its own git settings and hooks. Git trusts
them, and many of them name a program for git to run. `aikit` is built to
run nothing they name:

- Every git call goes through one runner, which runs no hook, drops the
  `GIT_*` variables that pick a repository (`GIT_DIR` and the like) and checks
  every object a fetch brings (`fetch.fsckObjects`).
- A pack's own repository is read through a git directory `aikit` makes.
  While `aikit` reads it, the hooks and attributes in that repository's `.git`
  are not loaded, and git never steps into a submodule, which has a `.git` of
  its own. In that step only `git rev-parse` and `git config` read the
  repository's `.git/config`, to find where things are and to copy a few
  settings that describe the disk; they run nothing it names. Your own git config (global and system) still
  applies: it is how `aikit` reaches a private address.
- Installing or bundling a skill from that repository then fetches its commit
  from the folder, which runs `git upload-pack` there. Upload-pack reads that
  repository's `.git/config` and `.git/info/attributes`. Git documents
  upload-pack as safe against the repository it serves, from git 2.45.1.
  `aikit` does not check your git version.

The runner is `cli/lib/safe-git.mjs`, the same file the `agent-readiness`
skill carries. Its opening comment states the threat, what must hold, and what
is left to git.

## Extensions

Any command `aikit` does not know runs `aikit-<command>` from `PATH`, the way
git runs `git-<command>`. `aikit aoh` runs `aikit-aoh`. An extension may be
written in any language.

An extension gets two variables: `AIKIT_VERSION`, the host's version, and
`AIKIT_BIN`, the host's own executable. For a shared helper, it runs a host
subcommand that prints one JSON object:

| Command | Prints |
| --- | --- |
| `aikit hash <skill folder>` | `{"dir", "hash", "files"}`: the folder, its content hash (the open skills CLI's `computedHash`) and how many files the hash covers |

These outputs are the contract with extensions: a field is never removed or
renamed.

## Tests

`node scripts/run-tests.mjs` runs the unit tests. The air-gap test runs the
whole path with the real scanner and network, then the site half with no
network; it is off by default:

```sh
AIKIT_E2E=1 node --test cli/tests/airgap.e2e.test.mjs
```

CI runs it as two jobs, the site one in a network namespace
(`.github/workflows/ci.yml`).
