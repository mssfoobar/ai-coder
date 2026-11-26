# Example

Write the audit scope to a file, draft a report from it, fill in the verdicts
from evidence, then finish it: score, validate and write the JSON, Markdown and
HTML together.

```bash
cat > /tmp/scope.json <<'JSON'
{
  "roots": ["."],
  "exclusions": [],
  "hosted": [],
  "verification": null,
  "developerAdded": [],
  "run": { "harness": "claude-code", "model": "<model id>" }
}
JSON

node /path/to/installed/agent-readiness/scripts/readiness.mjs draft /tmp/scope.json \
  --repo /path/to/repo --out /tmp/draft.json
```

`draft` only wraps `createReport`. It prints the applications it selected, the
number of entries and the draft's path. It never overwrites a file, so give
`--out` a path that does not exist yet. Every key of the scope is optional;
`named` lists the applications of a focused run.

In the draft, `inventory`, the selection, `revision` and `repository` are
already computed. A repository with no container build file is one application
at its root, `.`. For each entry in `verdicts`, decide PASS, FAIL or SKIP from
the criterion's disjuncts in `references/criteria.json` and write a one-line
summary. Give every observation an evidence entry. Add proposals.

The same from a script:

```js
import { writeFileSync } from 'node:fs';
import { TABLE, createReport, gitTree } from '/path/to/installed/agent-readiness/scripts/readiness.mjs';

const tree = gitTree('/path/to/repo');
const audit = { roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [] };
const draft = createReport({ table: TABLE, tree, audit, run: { harness: 'claude-code', model: '<model id>' } });
writeFileSync('/tmp/draft.json', `${JSON.stringify(draft, null, 2)}\n`);
```

Then finish it with the command, which only wraps `finishReport`:

```bash
node /path/to/installed/agent-readiness/scripts/readiness.mjs report /tmp/draft.json \
  --repo /path/to/repo --out ~/readiness-reports/repo
```

It prints the level and pass rate, the report's id and the path to
`readiness.html`, in a new directory under `--out`, and rewrites `--out`'s
`index.json` and `index.html`, which list every report there (an index file
it did not write, or a tracked one, is kept and a warning printed). Earlier reports
there become the new report's history and its list of changes; a report of
another repository is listed but never compared, so keep one output directory
per repository. On any error it writes nothing, prints each error and exits 1
(2 for a usage error).

The HTML gives the level and score, then the to-do list: the criteria to start
with, in order, then everything else that did not pass; what passed is folded
away at the end. It is one plain file with no script that loads nothing: open it
from disk in any browser, or print it. The Markdown leads with the to-do list.

A finished report can be rendered again later, on another machine and without
the repository, into a directory that does not exist yet:

```bash
node /path/to/installed/agent-readiness/scripts/readiness.mjs render \
  ~/readiness-reports/repo/readiness-20261012T080000Z-0123abcd/readiness.json --out /tmp/rendered
```

Import from the installed skill path.
Every written file, `readiness.json` included, redacts common secret shapes,
except that `readiness.json` keeps the identifiers validation re-checks
(application ids and directories, named and skipped applications, criterion
and disjunct ids, the repository, and audit paths that name tracked files or
directories) as written; the renderings and the index redact those too. Review
evidence for the repository's own credential formats before sharing a report.
Validation checks structure, selection and arithmetic, not the truth of the
evidence. The helper reads tracked files and git metadata; it never runs the
assessed project.
