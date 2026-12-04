# Readiness report format 4.0

A report is a local JSON object, the record, rendered from the same object to
Markdown (for terminals and agents) and to one self-contained HTML document (for
people). `scripts/readiness.mjs` is the checkable implementation: `createReport`
(and the `draft` command) builds the skeleton, `finishReport` (and the `report`
command) scores, validates and writes all three, and `validateReport` recomputes
everything mechanical and rejects a report that disagrees. Validation needs the
assessed checkout, so it runs once, in `finishReport`, before anything is
written; a report that fails it is never written. Rendering a finished report
needs only the report and the criteria table (see *Rendering*). The structure of
a finished report is published as [`report.schema.json`](report.schema.json)
(JSON Schema 2020-12). `finishReport` checks every report against it after
validation and before writing, so a draft whose finished report would not
conform writes nothing and gets errors naming the field.

The Markdown leads with the to-do list (see *The to-do list*), then the score,
then every result with its evidence. The HTML gives the level and score in one
short section first, then the same to-do list, then the evidence for each open
item, then what passed, folded away.

## Top level

| Field | Content |
| --- | --- |
| `schemaVersion` | `"4.0"`. A report of another schema major does not validate, is not rendered, and is listed as unreadable in a later report's history |
| `reportId` | set by `finishReport`: a UUID (`crypto.randomUUID`) naming this report; every rendering and the history index show it |
| `finishedAt` | ISO-8601 UTC time `finishReport` finished the report; `null` in a draft |
| `provenance` | set by `finishReport`: `{skill: {name, version}, table: {sha256}, generator, run}`, see *Provenance* |
| `tableVersion` | the bundled table's version (`"1.2"`) |
| `audit` | `roots`, `exclusions`, `hosted` (`[{kind: "forge" or "tracker", instance, reachable}]`, empty when none; `reachable` is whether the system answered when the run started, `null` in a new draft, and must be `true` in a finished report: `finishReport` refuses a draft recording `false`, naming the system, and writes nothing), `verification` (an object describing the selected verification scope, such as `{scope, commands}`; `null` when none selected), `developerAdded` |
| `named` | the developer's selection input: empty for a full run, or the applications of a focused run. A draft that carries `sampleSize` is refused |
| `inventory` | every application: `id`, `dir`, `stack`, `size`, `sampleable` (has code: size above 0), `developerAdded`, `selection` (`all-sampleable`, `developer-selected`, `not-selected`). See *Inventory and selection* |
| `history` | `{full, reason}`: whether the checkout holds full git history, and why not (`shallow checkout`, `no commit at HEAD`, or a git error) when it does not; recorded from the tree and shown in both renderings |
| `revision` | `{commit, clean}`: the commit at HEAD (full object name, `null` with no commit) and whether the tracked files matched it; validation rejects a report against a checkout at another commit |
| `repository` | `{id, basis, remote}`: which repository the report describes, see *Repository* |
| `verdicts` | one entry per repository-scope criterion, and per selected application for each application-scope criterion |
| `observations` | `[{id, evidence: [string, ...]}]`, no verdict |
| `scores` | `{general}` only: the report has one score. See *Scores* |
| `proposals` | each `{criterion, moves, kind, summary, acceptance, riskTrigger, requiresReview, effort, reach}`, ordered by the helper; see *Proposals* and `remediation.md` |
| `earlierReports` | set by `finishReport`: the earlier finished reports in the same output directory, ordered by finish time then directory name, each `{reportId, revision, finishedAt, tableVersion, tableSha256, level, rate, comparable, trend, unreadable}`; `comparable` is `compareReports(...).equivalent`, `trend` is `comparable`, `table-break` or `none`, and `tableSha256` is that report's own `provenance.table.sha256` (`null` when it records none). See *Table changes*. Copied, not recomputed by validation. |
| `changes` | set by `finishReport`: entries whose result differs from the most recent comparable earlier report, each `{criterion, app, from, to, since}` (`since` is that report's revision, which both renderings show). Never taken across a table break. Copied, not recomputed. |
| `spotCheck` | set by `finishReport`, always present: `{base, noBase, entries, removedApplications, addedApplications}`, every entry whose change since the base report can raise a score, for a person to check. See *Spot-check*. Copied, not recomputed. |
| `bridge` | set by `finishReport`, always present: `null`, or the bridge pair at a table change, `{reportId, tableVersions: {from, to}, axes: [{axis: "general", from, to, change}]}`. See *Table changes*. Copied, not recomputed. |
| `outcomes` | set by `finishReport`, always present: `{window, signals, records}`, three outcome signals with no verdict, computed from the pull request records the assessor collected from a declared forge, and the records kept. See *Outcome signals*. Copied, not recomputed. |

A draft (from `createReport` or the `draft` command) has no `reportId` or
`provenance`, and carries the run metadata as a top-level `run`; `finishReport`
moves it into the provenance. `inventory`, the selection and `repository` are
computed by the helper from the tree and audit scope. The assessor does not
decide them.

`schemaVersion`, `tableVersion` and `revision` stay at the top level and are not
repeated in `provenance`: drafts, history entries and `compareReports` read them
there, and a second copy would be one more thing to keep equal.

## The draft command

```bash
node <skill>/scripts/readiness.mjs draft <scope.json> --repo <path> --out <draft.json>
```

`draft` wraps `createReport`. `<scope.json>` holds the frozen audit scope:
`roots`, `exclusions`, `hosted`, `verification` and `developerAdded`, each
optional (the default is the whole repository, tracked files and git metadata
only), with optional `named` and `run`. The command writes the draft, with the
inventory, the selection and one unresolved entry per criterion (and per
selected application), to `--out`, and prints the applications selected, the
number of entries and the path. Each unresolved entry is `{criterion, app,
result: null, summary: null, disjuncts: [], overrides: [], skip: null, checked:
[]}`, so every field the assessor fills is there to see. The assessor fills in
the verdicts and the observations' evidence, and the `report` command finishes
it. A finished entry needs a result and a non-empty one-line summary.

It never overwrites a file: when `--out` exists it prints why and exits 1. It
exits 1, with one line and nothing written, for a scope file it cannot read or
that is not a JSON object, a scope whose `roots`, `exclusions`, `hosted`,
`developerAdded` or `named` is not a list, a repository it cannot read, a named
application the inventory does not have, and a `sampleSize`. On a usage error
it prints the usage and exits 2. Its printed lines are redacted and have the
checkout's path made relative, as the `report` command's are.

## Inventory and selection

- **One application per container build file** (`Dockerfile`,
  `<name>.Dockerfile`, `Containerfile`), outside directories named for
  fixtures, templates, assets, examples or tests. A build file in a
  subdirectory of another application's directory belongs to that
  application. Two build files in one directory are two applications,
  `<dir>#<file>`. A directory the developer adds (`audit.developerAdded`) is an
  application too, when it is in the audit scope.
- **The root application.** Where those rules find no application that holds
  code (no build file at all, or only build files beside no code, such as
  `docker/Dockerfile`), the repository is also one application at its root
  (`id` and `dir` both `.`), provided the root itself holds code or nothing
  else was found: a library, a command-line tool or a single service is still
  something an agent builds and tests as a unit. The fallback applies only
  when the root is in the audit scope, which it is unless an exclusion covers
  it or the audit has no root at all. With roots narrower than the repository,
  only the files in scope count toward its size.
- **Size and stack.** `size` counts the code files in the audit scope under the
  application's directory, not those of an application nested in it; `stack`
  comes from the first manifest found in its directory.
- **Selection.** With `named` empty, each application whose `sampleable` is
  true (it has code) is selected and labelled `all-sampleable`, in byte order
  of identifier; one with no code is inventoried and `not-selected`. Naming
  applications is a focused run, labelled `developer-selected`. A sample size
  is refused wherever it is given: `createReport`, `selectApplications`, the
  `draft` command and a draft that carries `sampleSize`.
- **Comparison.** `compareReports` has a `selection method` facet: `named` when
  any application is `developer-selected`, otherwise `every application with
  code`. A named subset is never comparable with a full run, even when the
  sets match.
- **Coverage.** Both renderings state how many applications were assessed out
  of how many were inventoried and how they were chosen. The Markdown's
  *Application coverage* list gives each application-scope criterion's passing
  and counted applications (`3 / 4`); the HTML gives them on the criterion's
  to-do item. A does-not-apply skip is not counted.

## Table changes

The criteria table changes over time, so the trend has to say whether the bar
moved or the repository did. Reports on different tables are never joined into
one line:

- **Table hash in comparison.** `compareReports` has a `table hash` facet: two
  reports whose recorded `provenance.table.sha256` differs are not comparable,
  even on the same table version (a hand-edited bundled table, say). A report
  that records no hash is compared on its table version alone.
- **Trend.** Each history entry records its `trend` against the new report:
  `comparable` (equivalent), `table-break` (not equivalent only in table version
  or table hash) or `none` (any other difference, such as another repository,
  audit scope or selection), and its own `tableSha256`, because `trend` is
  relative to the new report and two earlier table-break reports of one version
  may still be on different tables. Changes are only taken from a comparable
  report, never across a break.
- **Segments.** Each table is its own segment, keyed on table version and table
  hash (an entry with no hash joins a segment of its version). The Markdown
  marks each table-break entry "earlier table (0.9)" and states, after the
  list, where the table changed: "The criteria table changed from 0.9 to 1.0
  after report <id>", or "was edited" when only the hash differs. The HTML's
  *Earlier reports* table marks a table-break entry "(another criteria table)"
  and a `none` entry "(not comparable)".
- **Bridge.** When the new report was assessed from a clean tree and the
  history holds a table-break report of the same revision, also from a clean
  tree, the most recently finished of them is the new report's `bridge`: its id,
  both table versions, and in `axes` one entry named `general` with the earlier
  and new overall pass rate (`from`, `to`, as displayed) and `change`, the
  difference in points between the displayed rates. `axes` is empty when either
  report has no pass rate. The Markdown shows it at the break, as the change
  between tables at this revision, and says that it also holds run-to-run
  variation between the two assessments; the HTML does not show it. When no
  pair qualifies (another revision, or either tree dirty) `bridge` is `null`.
  To get one, assess the same clean revision with the previous skill release,
  then with the new one, into the same output directory.

## Proposals

A proposal names the applications it is expected to move rather than one
example of them (`references/remediation.md` has the fields):

- **`moves` replaces `app`.** An application-scope proposal lists in `moves`
  each application it is expected to move; validation requires each to be a
  FAIL of the proposal's criterion in the same report, listed once, at least
  one. A repository-scope proposal has no `moves`. A draft proposal that
  carries `app` is refused, naming the field and its index.
- **`reach` is the helper's.** `finishReport` computes each proposal's `reach`,
  `{entries, applications}`: the entries moved (1 for a repository-scope
  proposal, the length of `moves` otherwise) and, for an application-scope
  one, `{moved, failing}`, out of the applications that FAIL the criterion
  (`null` for a repository-scope one). Any `reach` in the draft is replaced.
  Both renderings show it ("9 of 9 failing applications", or the repository's
  entry); the Markdown also lists the applications in `moves`.
- **No counts in a summary.** Validation rejects a summary that states a count
  of applications, services, modules or criteria (a number, a run of digits
  with no dot inside, found anywhere in the text so the second `9` in `9/9`
  counts, or a word from one to twenty, followed within two words by one of
  those words), so the stated and computed reach cannot disagree.
- **`kind` and order.** Each proposal declares `kind`, `practice` or
  `document`. `finishReport` orders the proposals by the entries they move
  (most first), then effort (`small`, `medium`, `large`), then table order and
  application, after validation, so a validation error names a proposal by its
  index in the draft. `kind` does not affect the order; both renderings label a
  `document` proposal "Document only".
- **Where they are shown.** The Markdown lists them under *Proposals*, in the
  report's order. Both renderings show each proposal on its criterion's item in
  the to-do list.

## Spot-check

An improver, or evidence an improver shaped, can raise a score without
improving the repository. So every finished report lists, for a person to
check by hand, every entry whose change since its base can raise a score. No
sample is drawn.

- **Which changes.** From FAIL or an unreachability skip (both count as not
  passing) to PASS or to a does-not-apply skip (which leaves the counted
  entries), and from a does-not-apply skip to PASS. Any other change (to FAIL,
  to an unreachability skip, or away from PASS) cannot raise a score and is not
  listed. Only entries present in both reports are compared: the repository's
  entries, and those of each application in both.
- **The base.** The most recently finished earlier report in the output
  directory that the history can read, of the same repository, at a different
  revision, on the same table version and table hash (the version alone when
  either report records no hash), whatever its other comparison facets. So
  adding or removing an application, which makes every earlier report
  non-comparable and empties `changes`, does not empty the spot-check. A report
  of the same revision is never the base, so finishing one draft twice into one
  directory gives both finishes the same list.
- **The record.** `base` is `{reportId, revision, finishedAt}` of the base, or
  `null` with `noBase` saying why: `no-earlier-report` (none, or none on this
  table) or `same-revision` (every earlier report on this table is of the same
  revision). `entries` are in table order, then by application (the
  repository's first), each `{criterion, app, from, to, summary, holding,
  skipCondition}`: `from` and `to` are `PASS`, `FAIL`, `SKIP (unreachability)`
  or `SKIP (does-not-apply)`; `holding` lists a PASS's holding disjuncts
  (`{id, found}`); `skipCondition` is the table's condition for a move into a
  does-not-apply skip; `summary` is the new verdict's. `removedApplications`
  and `addedApplications` list, by id, the applications present only in the
  base or only in the new report: removing a failing application raises the
  overall pass rate, and renaming its directory does the same while giving it a
  new id. The helper cannot tell a rename from a removal and an addition. Any
  `spotCheck` in the draft is replaced.
- **Rendering.** Both renderings show a "Check these by hand" section with the
  base's id, revision and finish time, each entry's criterion, application
  ("repository" for a repository-scope one), earlier and new state and summary,
  and the applications under "Removed since the base" and "Added since the
  base". The Markdown also gives each entry's holding disjuncts with what was
  found, or its skip condition. The HTML gives that evidence in the criterion's
  own entry, under *Open items in detail* or *What passed*. With no base they say that no
  spot-check could be made and why, never an empty list.
- **What the helper does not check.** It reads the earlier reports after a
  shape check and does not authenticate them, so whoever can write to the
  output directory chooses the base; and it does not re-validate a finished
  report, so an edit made to `spotCheck` afterwards goes unnoticed. Both are
  process duties for whoever uses a report to judge an improvement: the report
  is the one the helper wrote, finished by a session that did not make the
  changes into a directory the improver cannot write to, and the reader
  confirms the base and checks each application removed or added since it.

## Outcome signals

Three signals sit beside the level as evidence of outcomes. They have no
verdict, and no score, level, comparison (`compareReports`), history trend or
change uses them.

- **Where they come from.** With a forge declared, the assessor collects pull
  request records into the draft's `outcomes.records`; the helper computes the
  signals from them when it finishes the report, replacing any window or
  signals the draft states. With no forge declared each signal is
  `not-checked` with system `forge`, and a draft carrying records is refused.
  With a forge declared and `records` left null (not collected), each is
  `not-checked` with system `forge` and the draft's `outcomes.reason`, or "the
  pull request records were not collected". With no commit at HEAD, each is
  `not-checked` with system `history`.
- **The records.** One per merged pull request: `number`; `mergedAt` (ISO-8601
  UTC); `mergeCommit` (the merge commit's SHA, or null); `title`; `body`;
  `type` (the Conventional Commits type, or null); `author` (`{login, bot}`,
  `bot` as the forge reports it); `commits`, each `{sha, trailers: [{key,
  value}], reverts}` (a trailer whose key names a credential, such as `Token`
  or `Api-Key`, keeps its value as `[REDACTED]`), where `reverts` lists the SHAs its message states in
  `This reverts commit <sha>` lines (an abbreviated SHA names the commit whose
  SHA starts with it); and `checks`, the conclusions of the checks on its first
  pushed head commit (empty when none ran). A follow-up fix is not a field: it
  is a record of its own. A malformed or repeated record (by `number`) is
  refused, the error naming the field and index. Collecting them needs a
  declared forge.
- **The window.** The 50 most recent records merged before the assessed
  revision's committer date (read from the checkout); records merged later are
  dropped before counting. `window` is `{before, size, count, first, last}`:
  that date, 50, the number of records counted and the numbers of the window's
  oldest and newest pull request. The helper cannot tell whether the assessor
  left a pull request out, so a reader checks the window against the forge.
- **The terms.** A record is *agent-authored* when its author login is on the
  skill's `references/coding-agent-accounts.json` accounts list, or when its
  author is not a bot and one of its commits carries a trailer whose key is
  `Co-authored-by` (any case) and whose value ends in an email address in angle
  brackets on that file's trailer list (any case). It *names* another when its
  title or body holds `#<number>` as a whole token (not followed by a digit) or
  the forge repository's `/pull/<number>` URL. It is a *revert* when its title
  begins with the word `Revert` and a space, or one of its commits reverts a
  SHA that is not one of its own commits; it *reverts* another when it is a
  revert and names it or one of its commits reverts the other's merge commit or
  one of its commits. The
  commits of a bot-authored record not on the accounts list are not read for
  either term. A record has a *follow-up fix* when a later record in the window
  reverts it, or names it and has type `fix`.
- **The signals.** `agent_pr_clean_merge`: agent-authored records with no
  follow-up fix, over agent-authored records. `revert_rate`: reverts over all
  records. `ci_first_push_pass`: records whose first pushed head commit ran at
  least one check and whose checks all concluded `success`, `neutral` or
  `skipped`, over records whose first pushed head commit ran at least one
  check. Each is `{status: "measured", numerator, denominator, display}`
  (`display` rounded half-up to one decimal), `{status: "empty"}` when its
  denominator is zero, or `{status: "not-checked", system, reason}`. A report
  whose `signals` omits one of the three or adds a fourth is refused.
- **Rendering.** Both renderings show the three signals after the score, under
  "Outcome signals (not scored)", each `not-checked` one with its system and
  reason and each `empty` one stated as such, with the window.
- **What the helper does not check.** It does not re-validate a finished
  report, so a count or record edited afterwards goes unnoticed; the records
  are kept so a reader can recompute the signals. Every string in a record is
  redacted like any report text.

## Provenance

| Field | Content |
| --- | --- |
| `skill` | `{name, version}`: the skill's `name` and `metadata.version`, read from its `SKILL.md` when the report is finished |
| `table` | `{sha256}`: the sha256 (hex) of the bundled `criteria.json` file's text with CRLF line endings read as LF, so a Windows checkout (`core.autocrlf`) and any other copy of the same release record the same hash; every other byte counts. `TABLE_SHA256` exports it |
| `generator` | `"readiness.mjs report"` when the command finished the report, `"finishReport"` when a tool called the function |
| `run` | `{harness, model}`, each an optional string (`{}` when none). These are the only run keys: a draft whose `run` has any other key, or a value that is not a string, is refused, so no free-form run metadata reaches a report (decision, 2026-10-12). |

Validation checks a finished report's `reportId` and `provenance` (a report
with either is judged as finished), including that `table.sha256` is the hash of
the table it is validated with.

## Repository

The helper computes the repository identity from git, through the same
hermetic git invocation as the rest of the tree reader (no inherited `GIT_*`
variables, no system or global config, includes not followed), and validation
recomputes it:

- **`remote`**: from the `origin` remote, else the only remote (with several and
  none named `origin`, no remote is chosen). The URL is read as the repository's
  config states it, without `insteadOf` rewriting, then normalised: scheme,
  user, password or token, query and fragment removed, trailing `/` and `.git`
  removed, `git@host:org/repo` written `host/org/repo`, the host lower-cased (a
  port is kept). A URL whose host is not a host name, an IPv6 address or
  either with a port once the userinfo is removed, or that still holds an `@`
  after its host or in a path with no host (a password or token holding an
  unencoded `/`, say), has no usable remote. `remote` is that form and `id` is
  `"sha256:"` and the hex sha256 of it, so `https://github.com/org/repo.git`
  and `git@github.com:org/repo.git` are one repository. A local path, a `file:`
  URL, a remote helper (`ext::...`) or a scheme other than `http`, `https`,
  `ssh` and `git` is no usable remote either, so `remote` never names the
  assessor's filesystem.
- **`root-commit`**: no usable remote, on a full clone: `id` is the sha256 of
  the sorted root commits (`git rev-list --max-parents=0 HEAD`), joined by line
  feeds; `remote` is `null`.
- **`unknown`**: no usable remote and a shallow clone (whose boundary commits
  look like roots) or no commit: `id` and `remote` are `null`.

Two reports are comparable only when both have a repository id and it is the
same (`compareReports` facet `repository`). A report of another repository, or
of an unknown one, in the output directory is listed in the history as not
comparable, and changes are never taken from it.

## Redaction

`finishReport` redacts the report with `redactSecrets` before it compares it
with earlier reports (which were redacted when they were finished, so both
sides of a comparison are in the same form), validates and writes, deny by
default: every string in the report, under any key, known or
not (a draft's extra keys are written, redacted), and every object key, is
redacted except at the
identifier paths validation checks exactly: `inventory[].id` and
`inventory[].dir` (both recomputed from the inventory rule), each entry of
`named` (which must match an inventoried application), each `app` in
`scores.general.skips` (recomputed), each verdict's
`criterion` and `app` and its disjunct and checked disjunct `id`s, each
proposal's `criterion` and each entry of its `moves` (each must be a FAIL of
that criterion), each change's `criterion` and `app`, and `repository`
(recomputed from git). Each entry of `audit.roots`, `audit.exclusions` and
`audit.developerAdded`, which the inventory is recomputed from, is kept when it
names a tracked file or directory of the checkout (`.` included): redacting one
of those would change what it names. Roots and developer-added directories must
name one, or the report is refused (see Local paths). An exclusion naming
nothing tracked (`node_modules`) is redacted like free text, which leaves a
plain repository-relative path as written. The other values that
are not free text (enumerations, versions, hashes, the report id) have no
secret shape, so redaction leaves them as they are. Validation compares the
recorded reasons it recomputes after redaction. In JSON a credential's name and
value are separate strings, which the `password=...` rule never sees together,
so a string or number under a key naming a credential (`secret`, `token`,
`password`, `passwd`, `api_key`, `private_key`) is replaced with `[REDACTED]`,
as is each string or number listed directly under one. An object under such a
key is not: its own keys decide, so a score keyed `secrets_management` keeps its
numbers. A draft also gets an empty
list for each optional list it leaves out (`named`, `proposals`,
`audit.developerAdded`, a verdict's `overrides` and `checked`) and a null
`skip`, so every finished report has the shape the schema requires.
So `readiness.json`, both renderings and the history index carry no secret
shape `redactSecrets` knows, with one exception: an identifier at one of the
paths above that itself has a secret's shape (an application directory named
like a token, say) is kept as written in `readiness.json`, so validation can
check it again. The renderings and the history index
redact it. Review evidence for the repository's own credential
formats before sharing a report: the redaction knows common shapes only.

## Local paths

After secret redaction, `finishReport` replaces the assessor's own local paths
in every string it redacts, and so in `readiness.json`, both renderings and
the history index; the `report` command does the same to
every line it prints, and `finishReport` to every error and warning it returns.
The `render` command is not given the checkout, so it replaces only the home
directory in what it prints, and prints its output paths as `--out` gives them,
adding no absolute path that was not typed. Only these literal paths are
replaced:

- the checkout's absolute path, as `--repo` gives it and as it resolves,
  becomes repository-relative: `<checkout>/svc/main.go` is `svc/main.go`, the
  checkout itself `.`. When `--repo` names a subdirectory, the top level of its
  git repository and its realpath become relative to that subdirectory too, as
  every path in the report is: `<top>/other/x` is `../other/x`, the top level
  `..`;
- the home directory (`os.homedir()`) and its realpath become `[HOME]`:
  `<home>/.npmrc` is `[HOME]/.npmrc`.

Each is matched with or without a trailing separator, with `/` or `\`
separators, and on macOS with or without the `/private` that `/tmp` and `/var`
resolve under; only as a whole path, never inside a longer name
(`/Users/alicé`, `/Users/alice~`: a name runs on through a letter, mark or digit
in any script and `_ - ~ + @`) or after a word, a dot or a separator (`/mnt/Users/alice`, `src/Users/alice`,
`./Users/alice`, `https://host/Users/alice`). A path following `://`
(`file://<checkout>`) or an escaped `\n` or `\t`, or glued to the start of a
word by one `+`, `-`, `@` or `~` (a diff line, `@<home>/body.json`) or by a
one-letter flag (`-I<checkout>/inc`, `-L<home>/lib`), is still replaced. The
user name alone is not replaced. Nothing else is rewritten, so URLs, routes and
relative paths stay as written, unless spelled exactly like the checkout or home
path: the match is literal, so assessing from a short path such as `/app` (a
container's working directory) or with the home `/root` also rewrites a route
`/app/login` to `login` and `pod:/root/.kube` to `pod:[HOME]/.kube`. Assess from
a distinctive path when routes matter. **Other absolute paths quoted as
evidence are not scrubbed**: another user's home directory, a CI workspace or a
mount point stays in the report as written. Review evidence for them before
sharing a report.

Audit paths cannot carry one: each entry of `audit.roots`, `audit.exclusions` and
`audit.developerAdded` must be a repository-relative path (`.`, `./svc` and
`svc/` are accepted), and each root and developer-added directory must also name
a tracked file or directory. An exclusion need not: `node_modules`, `dist` or
`.venv` is accepted and written as given. An empty, absolute (`/`, `\`, a drive
letter), `~`-prefixed entry, one with a `..` segment or a backslash, or a root or
developer-added directory naming nothing tracked is refused before anything is
written (an exclusion that redaction changes is checked again),
with an error naming the field and index, such as `audit.roots[0]`, never the
value. No validation, finishing or rendering error quotes a value from the draft
or from a report it reads; each names the field, its index or the criterion. A
repository-scope criterion is named `<criterion> (repository)`, as an application
criterion is `<criterion> (<application>)`.

## Rendering

`renderMarkdown(report, { table })` and `renderHtml(report, { table })` need no
checkout and do not re-run validation. Each checks only that it holds a
finished report it can render (`renderErrors`): a JSON object of schema major
4, with a `reportId`, `scores` and a `revision`, whose shape the renderers can
read. Otherwise it throws `Cannot render this report:` and one line per
problem. A report finished against another criteria table (an older version
such as 1.0, or the same version whose `provenance.table.sha256` differs from
the given table's) still renders, by identifier only and with no to-do list
(see *A report on another table* below), so it is never shown with
another table's wording. A
renderer trusts the report's scores: a hand-edited `readiness.json` renders as
edited, and checking it again needs the checkout (`validateReport`). It does
not trust the report to be redacted or well-formed: it renders the report
redacted whole (`redactAll`, identifiers included), and every value it prints
is escaped, rates, counts and enumerations too, so a hand-edited or received
`readiness.json` cannot put a secret or markup into a rendering.

The HTML (`scripts/lib/html.mjs`) is one plain static document: it opens from
disk, prints, and reads on a phone. It holds no `script` element of any kind;
`readiness.json`, written beside it, is the data. Its styles are inline, it has
no image, font or form control, it follows the system's colour scheme
(`prefers-color-scheme`), and when printed it opens its folds where the
browser lets CSS do so. The first element of its
head is a Content-Security-Policy, `default-src 'none'; style-src
'unsafe-inline'; base-uri 'none'; form-action 'none'`, so it loads nothing and
runs nothing. Every `href` is a fragment naming an `id` in the same document,
and every `id` is unique. Every string from the report and from the criteria
table is shown as text.

Its sections, in order: the header (repository, revision, finish time, report
id), *Score* (the level, the pass rate, the band rule, each category's rate,
the criteria not checked), *Start here* and *To do*, *Open items in detail*
(one closed fold per open criterion, by category in table order), *What
passed* (one closed fold holding a fold per criterion that is done or does not
apply), *Applications*, *Outcome signals*,
*Earlier reports* and *Changes since the last comparable report* (when there
are any), *Check these by hand*, *Observations* and *What was assessed* (the
audit scope, the git history, the skill and its version, the generator, the
table's hash and the run). The Markdown has the same content, and also the
proposals as a list, the application coverage, the counts by tag and by scope,
and the bridge.

The `render` command re-renders a finished report:

```bash
node <skill>/scripts/readiness.mjs render <readiness.json> --out <new dir>
```

It writes `readiness.md` and `readiness.html` into `--out`, which must not exist
yet: the command creates it, with any missing parent, building both files under a
temporary name beside it and renaming it into place. It never writes into an
existing directory, so it cannot overwrite a report, including the one it reads.
It prints both paths, as `--out` gives them, and exits 0; on any failure it
writes nothing, prints each error and exits 1; on a usage error, 2. Its output
is byte-identical to the files `finishReport` wrote, unless the report quotes
the home directory of whoever renders it, which rendering replaces with
`[HOME]` (see Local paths).

### The to-do list

The Markdown leads with the to-do list (`scripts/lib/todo.mjs`); the HTML puts
the level and score first and the to-do list straight after. The list is
computed from the verdicts and the proposals alone:

- **Start here.** The criteria the table names in `startHere.criteria`, in that
  order, each with its state, whether it is done or not. The bundled order is
  `confirmed`. Rendered with a table whose `startHere.status` is `proposed`
  (as table 1.0's was), both renderings say that the order is a proposal and
  has not been confirmed. The skill carries only its own table, so a 1.0
  report rendered by this release gets no to-do list and no such sentence. A table with no `startHere` gives no such section.
  A start-here item that is done shows the summary it passed on, so a caveat
  the assessor recorded stays beside "Done".
- **To do.** Every other criterion that is not passing, by category in table
  order. A category with nothing open is left out.
- **States.** *Done* (every counted entry passes, none missing a part),
  *Done, parts missing* (every counted entry passes, and a pass names a
  missing part), *To do* (an entry fails and none passes), *Partly done*
  (some entries fail and some pass), *Not checked* (an entry was skipped for
  unreachability and none fails) and *Does not apply* (every entry was
  skipped as not applying, or there is none). Only *Done* and *Does not
  apply* are closed; the rest are open.
- **Each open item** shows the assessor's summary for each entry that did not
  pass, each part missing from a pass ("Part 2 missing:" and the part's
  wording, after the application's id for an application criterion), what to declare so that a criterion not checked can be checked, and
  each proposal for the criterion. The HTML also says why the criterion
  matters. An application criterion shows how many applications pass. In the
  HTML the item's title links to the criterion's fold under *Results by
  category*.
- A line above the list counts the open start-here items and the other open
  criteria.
- A report whose `tableVersion` differs from the table's has no to-do list.

### Verdicts in plain words

Both renderings explain each verdict entry in plain words, from one view model
(`scripts/lib/ways.mjs`).

- A disjunct is a way. The Markdown numbers each way by its position in the
  criterion's `disjuncts` list in the table, found by looking its id up, and
  never by the number in its id. The HTML lists the ways in that order.
- The result word carries the result. An entry has a **line**, and a
  **detail** under it, only for what the result word and the ways' statuses
  can't show. No sentence restates the result, how many ways are met, which
  ways weren't needed, or whether the result counts in the pass rate.

  | Entry | Line | Detail |
  | --- | --- | --- |
  | PASS | none | none; for each part the PASS names as missing, "Part <n> missing:" and the part's wording |
  | FAIL | none | When ways were recorded `not checked`: what to do, as in "Run the assessment again and declare forge access at the start." |
  | FAIL with an override | The override's text exactly as the table writes it. The Markdown labels it "Override <id>: <text>". | As for FAIL |
  | Unreachability skip | The cause: "Forge access wasn't declared." (tracker likewise; "The git history was missing or too shallow.") | What to do, naming every system the criterion's rule needs ("on a full clone" for git history) |
  | Does-not-apply skip | "Doesn't apply when" and the table's condition | none |

- Each way has one status: *Met*, *Not met*, *Not needed* (a PASS records
  nothing for it) or *Not checked*, which names its cause, as in *Not checked
  (no forge access)*, except in a Not checked entry whose line already names
  that cause. An entry that does not apply lists no ways.
- Each way is shown with its status and where the evidence is (*in the
  repository*, *in the git history*, *in pull requests*, *in the forge
  settings*, *in the tracker*), then its id, then what was found. The HTML adds
  the table's wording for the way. A way that wasn't checked has no finding. A
  finding that only repeats the entry's summary (apart from spacing and a final
  full stop) is not shown again. A way the table does not have is shown with
  its status, id and finding only.
- Each entry's result reads *Pass*, *Fail*, *Not checked* (a SKIP for
  unreachability, which counts as not passing) or *Does not apply* (a SKIP as
  not applying, left out of the pass rate). In the HTML, a criterion's fold
  also carries one word for the whole criterion, with *Partial* for an
  application criterion some of whose applications pass and *Pass, parts
  missing* for one whose passes name a missing part; the fold of a criterion
  with parts lists them. The JSON keeps `PASS`,
  `FAIL` and `SKIP`, and the Markdown's score summary still counts entries by
  those codes.
- The Markdown's verdict table has the columns *Criterion*, *Application*,
  *Result*, *Detail* and *What we found*. The *Detail* cell holds the line and
  detail, when the entry has them, then each way in table order, each ending
  with a full stop, as
  `1. Met · in the repository · test_isolation.d1. Found: <found>.`.
- In the HTML, each criterion is a fold under its category: its title, its
  result word and its id, then why it matters and its source, then one entry
  per application (or one for the repository), each with its result word, its
  summary, its line and detail, and its ways.

### A report on another table

When the report was finished against another criteria table (its
`tableVersion` differs, as for a table 1.0 report, or its
`provenance.table.sha256` differs from the given table's), neither rendering
shows that table's wording or way numbers: each way reads by its id, there is
no to-do list and no application coverage, the HTML gives no criterion an
anchor, and both say so once: "Note: This report used criteria table 1.1, not
1.2, so its criteria and ways are shown by identifier only." For the same
version with another hash the note reads "Note: This report used another copy
of criteria table 1.2 than this skill carries, so its criteria and ways are
shown by identifier only." An entry that names a criterion, way or
override the table does not have (a way checked before an unreachability skip
included) reads the same way, and the note lists the ids ("Note: Criteria table
1.0 doesn't have pr_templates.d9, so it is shown by identifier only.").

## The history index

After a finish succeeds, `finishReport` rewrites `index.json` and `index.html`
in the output directory from every readable report in it (this schema major,
parseable), oldest first. Each `index.json` entry is `{reportId, dir,
finishedAt, revision, repository, tableVersion, schemaVersion, level, rate,
comparable}`, with `level` and `rate` from the report's score and `comparable`
whether `compareReports` finds the report equivalent to the newest one in the
directory (the newest is compared with itself, so it reads `false` only when its
repository is unknown). `index.html` is one page that loads nothing and runs no
script; it links each report's `readiness.html`
with each path segment URL-encoded. Each file is written under a temporary name
and renamed into place.

The index never replaces a file this tool did not write. Neither file is
written, and the finish returns a warning, when either `index.json` or
`index.html` in the output directory is a tracked file of the assessed
repository, or already exists and is not this tool's: an `index.html` without
the `<meta name="generator" content="agent-readiness history index">`
marker (or `ai-coder-readiness history index`, the skill's earlier name), or an `index.json` that is not a non-empty list of index rows. So an
output directory that is a documentation site, or the repository's root, keeps
its own index.

The index is derived: the reports are the record, and deleting the index loses
nothing, because the next finish rebuilds it. A failure to write it never fails
or undoes the report: `finishReport` returns it in `warnings`, and the command
prints it as a `warning:` line and still exits 0. The two renames are separate
steps, so when `index.json` lands and `index.html` does not, the warning says
which was rewritten; the two disagree until the next finish rewrites both.

## Verdict entries

```json
{
  "criterion": "reproducible_install",
  "app": null,
  "result": "FAIL",
  "summary": "no lockfile is tracked",
  "disjuncts": [{ "id": "reproducible_install.d1", "holds": false, "found": "package.json has no lockfile beside it" }],
  "overrides": [],
  "skip": null,
  "checked": []
}
```

- `result` is `PASS`, `FAIL` or `SKIP`.
- `summary` is one line (no line feed, carriage return, U+2028 or U+2029) of
  what was found; the renderings show it beside the result.
- Each disjunct in the table is marked `in-tree`, `hosted` (with its system,
  `forge` or `tracker`, or `["forge", "tracker"]` for one that needs both) or
  `history` (read from git history). Only the table's own disjunct ids may
  appear in `disjuncts` and `checked`.
- A PASS names at least one of the criterion's disjuncts with `holds: true` and
  what was `found`, lists no override, and may not rely on a hosted disjunct in
  an undeclared system.
- **Parts.** A criterion with `parts` in the table was merged from several
  practices. Its ways say how the parts count: it passes when at least one
  part that applies holds. A part whose condition does not hold (its "where",
  or a repository with nothing for it to cover) does not apply: it neither
  holds nor is missing. A PASS of such a criterion lists in `missing` the ids
  of the parts that apply and do not hold, by any of its ways; an empty list when none is missing. Each id is a part of that
  criterion, named once, and never every part (that is a FAIL). `missing` is
  refused on a FAIL, a SKIP, and any verdict of a criterion without parts, so
  a report on table 1.0, which has no parts, carries none. A PASS with missing
  parts counts as a pass in every score.
- A FAIL lists every disjunct the table gives, each with `found`. A hosted
  disjunct in an undeclared system has `found: "not checked"` and its `system`
  (for one that needs both, a system the audit did not declare); a history
  disjunct the checkout cannot settle has `found: "not checked"` and
  `system: "history"` (not allowed on a full clone). A FAIL with a holding
  disjunct must list the overriding condition (`overrides`) that triggered.
  A finding's `system`, when given, is `forge`, `tracker` or `history`.
- A SKIP carries `skip: {kind, system}` matching the table's skip condition; a
  does-not-apply skip has `system: null`, and where the table's skip names two
  systems the verdict names one the audit did not declare. An unreachability
  skip lists every in-tree disjunct under `checked`, none holding, may not name
  a system the audit declared, and may not name `history` on a full clone.
  Where the table also gives the criterion a `thenSkip` (a does-not-apply skip
  after its unreachability skip), a does-not-apply SKIP is accepted only when
  the audit declared every system the table's `skip` names.

A malformed report (a missing field, a value of the wrong type) is rejected with
errors; validation never throws and never reports such a report valid.

Validation depends on the tree it is given. In particular, a report that left
history disjuncts "not checked" on a shallow checkout is rejected when validated
against a full clone, which can settle them. Validate against a checkout of the
same depth as the one assessed.

## Scores

`scores` is `{general}`: the report has one score. `general` is `null` when no
criterion has a counted entry, otherwise:

| Field | Meaning |
| --- | --- |
| `rate` | the overall pass rate: `{num, den, display}`, an exact reduced fraction and its percentage rounded half-up to one decimal |
| `level` | from the exact rate: 1 below 20%, 2 from 20%, 3 from 40%, 4 from 60%, 5 from 80% |
| `criteria` | `{id: {passed, counted}}` for every scored criterion; its score is `passed / counted` |
| `categories` | `{group: rate or null}`, one per criterion group |
| `couldNotCheck` | `[{criterion, entries, system}]`: criteria with any unreachability skip |
| `pass`, `fail` | PASS and FAIL entry counts (not the basis of the rate) |
| `parts` | `repo` and `app`, each `{rate, criteria, pass, fail}`: the same over the repository-scope and the application-scope criteria; a part's `rate` is `null` when it has no scored criterion |
| `skips` | every skip with `criterion`, `app`, `kind`, `system`, sorted by criterion then application |
| `tags` | counted entries per determinism tag: `tree`, `history`, `forge` |

An entry is **counted** unless it was skipped as does-not-apply: an
unreachability skip counts as not passing, so the level is a floor that
declaring a hosted system can only raise. A criterion's score is the share of
its counted entries that passed; the overall rate is the mean of criterion
scores, so it is not the ratio of entry counts. Validation recomputes every
field and rejects a report whose stated values differ.
