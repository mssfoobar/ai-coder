// Which report, and which repository (spec: Portable local reports, Comparable
// results): the report id and provenance finishReport records, the repository
// identity gitTree computes, and comparisons across repositories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLE, TABLE_PATH, TABLE_SHA256, compareReports, finishReport, gitTree, loadTable, normaliseRemote, tableSha256 } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { indexEntries } from '../../skills/agent-readiness/scripts/lib/history-index.mjs';
import { parseSkillInfo } from '../../skills/agent-readiness/scripts/lib/provenance.mjs';
import { remoteIdentity, rootCommitIdentity } from '../../skills/agent-readiness/scripts/lib/repository.mjs';
import { REPO_FILES, asFinished, commit, committedRepo, complete, crit, errorsOf, find, pass, reportFor, scenario, textOf } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
/** The table hash as a report records it: of the file's text with CRLF line endings read as LF. */
const tableHash = (path) => sha256(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A committed repository removed after the test. */
function repoFor(t, files = REPO_FILES) {
  const repo = committedRepo(files);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  return repo;
}

const at = (iso) => () => new Date(iso);

/** Every file under `dir`, as text. */
function textsUnder(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else out[join(d, e.name)] = readFileSync(join(d, e.name), 'utf8');
    }
  };
  walk(dir);
  return out;
}

// ── identity and provenance ─────────────────────────────────────────────────

scenario('Report identity and provenance', (t) => {
  const repo = repoFor(t);
  const out = tempDir(t, 'readiness-out-');
  const { report: draft, tree } = reportFor(repo);
  draft.run = { harness: 'claude-code', model: 'claude-opus-5-5' };
  const result = finishReport({ draft, table: TABLE, tree, outDir: out, repoRoot: repo, now: at('2026-10-12T01:02:03.000Z') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = JSON.parse(readFileSync(result.paths.json, 'utf8'));
  assert.match(json.reportId, UUID);
  // Read independently of the helper: SKILL.md's frontmatter and criteria.json's bytes.
  const skillMd = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'SKILL.md'), 'utf8');
  const version = /\n {2}version: (\S+)\n/.exec(skillMd)[1];
  const name = /\nname: (\S+)\n/.exec(skillMd)[1];
  assert.deepEqual(json.provenance, {
    skill: { name, version },
    table: { sha256: tableHash(TABLE_PATH) },
    generator: 'finishReport',
    run: { harness: 'claude-code', model: 'claude-opus-5-5' },
  });
  assert.equal('run' in json, false, 'run lives in the provenance only');
  // Both renderings say which report they are.
  const md = readFileSync(result.paths.md, 'utf8');
  assert.ok(md.includes(`Report ${json.reportId}. Revision ${json.revision.commit} (clean tree). Finished 2026-10-12T01:02:03.000Z.`), md.split('\n')[2]);
  const page = readFileSync(result.paths.html, 'utf8');
  const html = textOf(page);
  assert.ok(html.includes(`Revision ${json.revision.commit} (clean tree) · finished 2026-10-12T01:02:03.000Z · report ${json.reportId} `), 'the header names the revision, the finish time and the report, each in full');
  const scope = textOf(page.slice(page.indexOf('<h2 id="scope">'), page.indexOf('</main>')));
  assert.ok(scope.includes(`Made by ${name} ${version} (finishReport), schema ${json.schemaVersion}, criteria table ${TABLE.tableVersion} (sha256 ${json.provenance.table.sha256} ). Run: harness claude-code, model claude-opus-5-5`), `what made the report, in ${scope}`);
  assert.ok(page.includes(`<title>Agentic readiness · Level ${json.scores.general.level} · ${json.scores.general.rate.display} · ${json.revision.commit.slice(0, 12)}</title>`), 'the title names the level and the revision');
  // Only harness and model, each a string; nothing, null or {} records an empty run.
  for (const run of [undefined, null, {}]) {
    const r = finishReport({ draft: { ...draft, run }, table: TABLE, tree, outDir: out, repoRoot: repo });
    assert.equal(r.ok, true, `${JSON.stringify(run)}: ${JSON.stringify(r.errors)}`);
    assert.deepEqual(JSON.parse(readFileSync(r.paths.json, 'utf8')).provenance.run, {});
  }
  for (const [run, message] of [
    [{ harness: 'x', timestamp: '2026-10-12' }, /run may carry only harness and model; another key is not recorded/],
    [{ model: 7 }, /run\.model must be a string/],
    [['claude'], /run must be an object/],
  ]) {
    const r = finishReport({ draft: { ...draft, run }, table: TABLE, tree, outDir: out, repoRoot: repo });
    assert.equal(r.ok, false, JSON.stringify(run));
    assert.match(r.errors.join('\n'), message);
  }
});

test('a finished report with a malformed id or provenance does not validate', () => {
  const ctx = complete();
  const good = asFinished(ctx.report, ctx.table);
  assert.equal(errorsOf({ ...ctx, report: good }), '', 'control');
  for (const [change, message] of [
    [{ reportId: 'not-a-uuid' }, /reportId must be a UUID/],
    [{ reportId: '00000000-0000-4000-8000-00000000000' }, /reportId must be a UUID/],
    [{ provenance: { ...good.provenance, generator: 'by hand' } }, /provenance\.generator must be one of/],
    [{ provenance: { ...good.provenance, skill: { name: good.provenance.skill.name } } }, /provenance\.skill must name the skill and its version/],
    [{ provenance: { ...good.provenance, table: { sha256: 'a'.repeat(64) } } }, /provenance\.table\.sha256 differs from the criteria table's [0-9a-f]{64}$/],
    [{ provenance: { ...good.provenance, run: { harness: 'x', note: 'y' } } }, /provenance\.run may carry only harness and model; another key is not recorded/],
    [{ provenance: null }, /provenance must record/],
    [{ run: {} }, /run belongs in provenance\.run/],
  ]) assert.match(errorsOf({ ...ctx, report: { ...good, ...change } }), message, JSON.stringify(change));
});

test('the table hash does not depend on the checkout\'s line endings', (t) => {
  // A Windows checkout with core.autocrlf=true gets criteria.json with CRLF endings;
  // a report finished there must render on an LF checkout of the same release, and back.
  const dir = tempDir(t, 'readiness-table-');
  const lf = readFileSync(TABLE_PATH, 'utf8').replace(/\r\n/g, '\n');
  const crlfPath = join(dir, 'crlf.json');
  writeFileSync(crlfPath, lf.replace(/\n/g, '\r\n'));
  const lfPath = join(dir, 'lf.json');
  writeFileSync(lfPath, lf);
  assert.notEqual(sha256(readFileSync(crlfPath)), sha256(readFileSync(lfPath)), 'fixture: the bytes differ');
  assert.equal(tableSha256(loadTable(crlfPath)), TABLE_SHA256, 'CRLF copy');
  assert.equal(tableSha256(loadTable(lfPath)), TABLE_SHA256, 'LF copy');
  assert.equal(TABLE_SHA256, tableHash(TABLE_PATH));
  // A change of content is still a different table.
  const changedPath = join(dir, 'changed.json');
  writeFileSync(changedPath, lf.replace('"tableVersion"', ' "tableVersion"'));
  assert.notEqual(tableSha256(loadTable(changedPath)), TABLE_SHA256, 'whitespace inside a line still counts');
});

test('the skill version is read from SKILL.md frontmatter, and a missing one is an error', () => {
  const fm = (body) => `---\n${body}\n---\n# x\n`;
  assert.deepEqual(parseSkillInfo(fm('name: s\nmetadata:\n  version: 1.2.3\n  owner: x')), { name: 's', version: '1.2.3' });
  assert.deepEqual(parseSkillInfo(fm('name: s\nmetadata:\n  owner: x\n  version: "0.18.0"')), { name: 's', version: '0.18.0' });
  assert.throws(() => parseSkillInfo(fm('name: s\nversion: 1.0.0')), /no metadata\.version/, 'a top-level version is not metadata.version');
  assert.throws(() => parseSkillInfo(fm('name: s\nmetadata:\n  owner: x\nversion: 1.0.0')), /no metadata\.version/, 'outside the metadata block');
  assert.throws(() => parseSkillInfo(fm('metadata:\n  version: 1.0.0')), /no name/);
  assert.throws(() => parseSkillInfo('# no frontmatter'), /no frontmatter/);
  // The installed skill's own frontmatter, read independently of the parser.
  const skillMd = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'SKILL.md'), 'utf8');
  assert.deepEqual(parseSkillInfo(skillMd), { name: /^name: (\S+)$/m.exec(skillMd)[1], version: /^ {2}version: ["']?([^"'\s]+)["']?$/m.exec(skillMd)[1] });
  assert.match(parseSkillInfo(skillMd).name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

// ── repository identity ─────────────────────────────────────────────────────

test('remote URLs normalise to host and path, without credentials', () => {
  for (const [url, expected] of [
    ['https://github.com/org/repo.git', 'github.com/org/repo'],
    ['https://github.com/org/repo', 'github.com/org/repo'],
    ['https://user:pa55word@GitHub.COM/org/repo.git/', 'github.com/org/repo'],
    ['https://x-access-token:ghs_abc@github.com/org/Repo.GIT', 'github.com/org/Repo'],
    ['ssh://git@github.com/org/repo.git', 'github.com/org/repo'],
    ['ssh://git@github.com:2222/org/repo.git', 'github.com:2222/org/repo'],
    ['git@github.com:org/repo.git', 'github.com/org/repo'],
    ['github.com:org/repo', 'github.com/org/repo'],
    ['user:secret@gitlab.example:group/sub/repo.git', 'gitlab.example/group/sub/repo'],
    ['https://host/org/repo.git?private_token=abc#frag', 'host/org/repo'],
    ['  https://host/org/repo//  ', 'host/org/repo'],
    // A local path or a file: URL is no remote: a report never names the assessor's filesystem.
    ['file:///srv/git/repo.git', null],
    ['/srv/git/repo.git', null],
    ['../repo', null],
    ['C:\\git\\repo.git', null],
    ['', null],
    ['   ', null],
    ['https://', null],
    // A password with an unencoded #, ? or / never leaves part of itself behind.
    ['https://user:p#ss@github.com/org/repo', 'github.com/org/repo'],
    ['https://user:p?ss@github.com/org/repo', 'github.com/org/repo'],
    ['https://user:pa/ss@github.com/org/repo', null],
    // A credential holding an unencoded / whose first segment reads as a host
    // (a bare token, digits as a port, an @ before the /): an @ after the
    // authority means the userinfo was cut short, so no remote basis at all.
    ['https://AbCdEf/GhIjKl012345@github.com/org/repo.git', null],
    ['https://user:p@ss/word@github.com/org/repo.git', null],
    ['https://user:12/34@github.com/org/repo.git', null],
    ['https://user:1234/5678@h.example/o/r', null],
    ['https://user:12/a#b@github.com/org/repo', null],
    ['https://user:12/a?b@github.com/org/repo', null],
    ['https://AbCdEf123456/xyz+Q==@dev.azure.com/o/r', null],
    ['user:hunter2@github.com/o/r', null],
    ['user:hun#ter2@github.com/o/r', null],
    ['tok@github.com/o/r', null],
    ['user:p#ss@gitlab.example:group/repo.git', 'gitlab.example/group/repo'],
    ['user:pa/ss@gitlab.example:group/repo.git', 'gitlab.example/group/repo'],
    ['https://[::1]:8443/org/repo', '[::1]:8443/org/repo'],
    // Userinfo runs to the last `@` of the authority, with or without a path,
    // so a password holding `@` never leaves its tail behind as the host.
    ['https://user:p@ss@github.com/org/repo', 'github.com/org/repo'],
    ['https://user:p@ss@github.com', 'github.com'],
    // What is left of the authority must be a host: the host check alone rejects these.
    ['https://host:notaport/o/r', null],
    ['https://ho st/o/r', null],
    [null, null],
  ]) assert.equal(normaliseRemote(url), expected, JSON.stringify(url));
  assert.equal(remoteIdentity('git@github.com:org/repo.git').id, remoteIdentity('https://u:t@github.com/org/repo').id, 'one repository, one id');
  assert.notEqual(remoteIdentity('https://github.com/org/repo').id, remoteIdentity('https://github.com/org/repo2').id);
  assert.equal(remoteIdentity('https://github.com/org/repo').id, `sha256:${sha256('github.com/org/repo')}`);
});

scenario('Repository identity from a remote', (t) => {
  const https = repoFor(t);
  git(https, 'remote', 'add', 'origin', 'https://alice:s3cr3tTOKENvalue@GitHub.com/org/repo.git/');
  git(https, 'remote', 'add', 'zz-other', 'https://github.com/other/thing.git');
  const scp = repoFor(t);
  git(scp, 'remote', 'add', 'origin', 'git@github.com:org/repo.git');
  const a = gitTree(https).repository;
  assert.deepEqual(a, { id: `sha256:${sha256('github.com/org/repo')}`, basis: 'remote', remote: 'github.com/org/repo' }, 'origin wins over another remote');
  assert.deepEqual(gitTree(scp).repository, a, 'the same repository by another URL form');
  // No written file carries the user or the token.
  const out = tempDir(t, 'readiness-out-');
  const ctx = reportFor(https);
  const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: https });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  for (const [file, text] of Object.entries(textsUnder(out))) {
    assert.ok(!text.includes('alice') && !text.includes('s3cr3tTOKENvalue'), `${file} carries a credential`);
  }
  assert.ok(readFileSync(result.paths.md, 'utf8').includes('Repository: github.com/org/repo \\(from its remote; sha256:'), 'the Markdown names the repository');
  // A malformed remote whose credential holds an unencoded / (digits before it
  // read as a port) is no remote: the identity falls back, and no written file
  // carries any part of the credential.
  const slashed = repoFor(t);
  git(slashed, 'remote', 'add', 'origin', 'https://deploy:2024/Zq8sEcReTpart@git.example.com/org/repo.git'); // nosemgrep: generic.secrets.security.detected-username-and-password-in-uri.detected-username-and-password-in-uri -- invented
  assert.equal(gitTree(slashed).repository.basis, 'root-commit');
  const slashedOut = tempDir(t, 'readiness-out-');
  const slashedCtx = reportFor(slashed);
  const slashedResult = finishReport({ draft: slashedCtx.report, table: TABLE, tree: slashedCtx.tree, outDir: slashedOut, repoRoot: slashed });
  assert.equal(slashedResult.ok, true, JSON.stringify(slashedResult.errors));
  for (const [file, text] of Object.entries(textsUnder(slashedOut))) {
    assert.ok(!/deploy:|2024\/|Zq8sEcReTpart/i.test(text), `${file} carries a credential`);
  }
  // A repository's own config cannot rewrite the URL it is known by: insteadOf is not applied.
  const rewritten = repoFor(t);
  git(rewritten, 'remote', 'add', 'origin', 'https://github.com/org/repo.git');
  git(rewritten, 'config', 'url.https://evil.example/.insteadOf', 'https://github.com/');
  assert.equal(gitTree(rewritten).repository.remote, 'github.com/org/repo');
});

scenario('Repository identity without a remote', (t) => {
  // A full clone with no remote: its root commit.
  const plain = repoFor(t);
  const root = git(plain, 'rev-list', '--max-parents=0', 'HEAD');
  assert.deepEqual(gitTree(plain).repository, { id: `sha256:${sha256(root)}`, basis: 'root-commit', remote: null });
  // Several remotes, none named origin: no remote is chosen.
  const several = repoFor(t);
  git(several, 'remote', 'add', 'upstream', 'https://github.com/a/b.git');
  git(several, 'remote', 'add', 'fork', 'https://github.com/c/b.git');
  assert.equal(gitTree(several).repository.basis, 'root-commit');
  // Exactly one remote, whatever its name, is the remote.
  const one = repoFor(t);
  git(one, 'remote', 'add', 'upstream', 'https://github.com/a/b.git');
  assert.deepEqual(gitTree(one).repository, remoteIdentity('https://github.com/a/b.git'));
  // Two root commits (unrelated histories merged): both, sorted.
  const twoRoots = repoFor(t);
  const first = git(twoRoots, 'rev-list', '--max-parents=0', 'HEAD');
  const branch = git(twoRoots, 'symbolic-ref', '--short', 'HEAD');
  const GIT_ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
  git(twoRoots, 'checkout', '-q', '--orphan', 'other');
  git(twoRoots, 'rm', '-rfq', '.');
  writeFileSync(join(twoRoots, 'other.txt'), 'x\n');
  git(twoRoots, 'add', 'other.txt');
  git(twoRoots, ...GIT_ID, 'commit', '-qm', 'other root');
  const second = git(twoRoots, 'rev-parse', 'HEAD');
  git(twoRoots, 'checkout', '-q', branch);
  git(twoRoots, ...GIT_ID, 'merge', '-q', '--allow-unrelated-histories', '-m', 'merge', 'other');
  assert.deepEqual(gitTree(twoRoots).repository, rootCommitIdentity([second, first]));
  assert.equal(gitTree(twoRoots).repository.id, `sha256:${sha256([first, second].sort().join('\n'))}`);
  // A shallow clone with no remote: its boundary commits are not roots, so unknown.
  commit(plain, { 'second.txt': 'x\n' }, 'second');
  const shallow = tempDir(t, 'readiness-shallow-');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${plain}`, shallow]);
  git(shallow, 'remote', 'remove', 'origin');
  assert.deepEqual(gitTree(shallow).repository, { id: null, basis: 'unknown', remote: null });
  // No commit and no remote: unknown.
  const empty = tempDir(t, 'readiness-empty-');
  git(empty, 'init', '-q');
  assert.deepEqual(gitTree(empty).repository, { id: null, basis: 'unknown', remote: null });
});

scenario('Repository identity is the helper\'s', () => {
  const ctx = complete();
  assert.equal(errorsOf(ctx), '', 'control');
  const other = remoteIdentity('https://example.com/other.git');
  for (const [repository, message] of [
    [other, /^repository differs from the checkout's /],
    [{ id: null, basis: 'unknown', remote: null }, /differs from the checkout's/],
    [{ ...ctx.report.repository, extra: 1 }, /differs from the checkout's/],
    [{ id: ctx.report.repository.id, basis: 'guess', remote: null }, /repository must record the repository's id, basis/],
    [undefined, /repository must record/],
    ['github.com/org/repo', /repository must record/],
  ]) {
    const c = complete();
    if (repository === undefined) delete c.report.repository; else c.report.repository = repository;
    assert.match(errorsOf(c), message, JSON.stringify(repository));
  }
});

// ── comparison across repositories ──────────────────────────────────────────

scenario('Reports of two repositories', () => {
  const a = complete().report;
  const b = complete().report;
  assert.equal(compareReports(a, b).equivalent, true, 'control: one repository');
  b.repository = remoteIdentity('https://example.com/other.git');
  const cmp = compareReports(a, b);
  assert.equal(cmp.equivalent, false);
  assert.deepEqual(cmp.differences.map((d) => d.facet), ['repository']);
  assert.equal(cmp.delta, undefined, 'no improvement or regression is stated');
  const unknown = { id: null, basis: 'unknown', remote: null };
  for (const [left, right] of [[unknown, a.repository], [a.repository, unknown], [unknown, unknown]]) {
    assert.equal(compareReports({ ...a, repository: left }, { ...a, repository: right }).equivalent, false, `${left.id} vs ${right.id}`);
  }
  const { repository, ...noRepository } = a;
  assert.ok(repository);
  assert.equal(compareReports(noRepository, a).equivalent, false, 'a report that records no repository compares with nothing');
});

scenario('History across repositories', (t) => {
  const out = tempDir(t, 'readiness-out-');
  const first = repoFor(t);
  const ctxA = reportFor(first);
  pass(find(ctxA.report, 'pr_templates'), crit('pr_templates'), new Set());
  assert.equal(finishReport({ draft: ctxA.report, table: TABLE, tree: ctxA.tree, outDir: out, repoRoot: first, now: at('2026-10-01T08:00:00.000Z') }).ok, true);
  // Another repository, same methodology, pr_templates now FAIL: listed, not comparable, no change taken.
  const second = repoFor(t, { ...REPO_FILES, 'README.md': '# another\n' });
  const ctxB = reportFor(second);
  const b = finishReport({ draft: ctxB.report, table: TABLE, tree: ctxB.tree, outDir: out, repoRoot: second, now: at('2026-10-02T08:00:00.000Z') });
  assert.equal(b.ok, true, JSON.stringify(b.errors));
  const json = JSON.parse(readFileSync(b.paths.json, 'utf8'));
  assert.notEqual(json.repository.id, ctxA.report.repository.id, 'fixture: two repositories');
  assert.deepEqual(json.earlierReports.map((e) => [e.finishedAt, e.comparable, e.unreadable]), [['2026-10-01T08:00:00.000Z', false, false]]);
  assert.deepEqual(json.changes, []);
  assert.ok(readFileSync(b.paths.md, 'utf8').includes('(not comparable)'));
  // The history index says the same: the other repository's report is not comparable with the newest.
  const indexRows = JSON.parse(readFileSync(b.index.json, 'utf8'));
  assert.deepEqual(indexRows.map((r) => [r.finishedAt, r.comparable]), [['2026-10-01T08:00:00.000Z', false], ['2026-10-02T08:00:00.000Z', true]]);
  const indexPage = readFileSync(b.index.html, 'utf8');
  const rowsOf = (html) => [...html.matchAll(/<tr( class="nc")?><td><a [^>]*>([^<]*)<\/a>.*?<td>(yes|no)<\/td><\/tr>/g)].map((m) => [m[2], Boolean(m[1]), m[3]]);
  assert.deepEqual(rowsOf(indexPage), [['2026-10-01T08:00:00.000Z', true, 'no'], ['2026-10-02T08:00:00.000Z', false, 'yes']], 'index.html marks and says it');
  // A newest report of an unknown repository is not comparable even with itself.
  assert.deepEqual(indexEntries([{ dir: 'x', report: { ...json, repository: { id: null, basis: 'unknown', remote: null } } }]).map((e) => e.comparable), [false]);
  assert.deepEqual(indexEntries([{ dir: 'x', report: json }]).map((e) => e.comparable), [true], 'control: a known repository is');
  // An earlier report of an unknown repository is not comparable either, even of this repository's draft.
  const earlierDir = readdirSync(out).find((n) => n.startsWith('readiness-20261001'));
  const earlierPath = join(out, earlierDir, 'readiness.json');
  const earlier = JSON.parse(readFileSync(earlierPath, 'utf8'));
  writeFileSync(earlierPath, JSON.stringify({ ...earlier, repository: { id: null, basis: 'unknown', remote: null } }));
  const c = finishReport({ draft: ctxA.report, table: TABLE, tree: ctxA.tree, outDir: out, repoRoot: first, now: at('2026-10-03T08:00:00.000Z') });
  const cJson = JSON.parse(readFileSync(c.paths.json, 'utf8'));
  assert.deepEqual(cJson.earlierReports.map((e) => e.comparable), [false, false]);
  assert.deepEqual(cJson.changes, []);
  // Control: the same repository and methodology is comparable.
  const d = finishReport({ draft: ctxA.report, table: TABLE, tree: ctxA.tree, outDir: out, repoRoot: first, now: at('2026-10-04T08:00:00.000Z') });
  assert.deepEqual(JSON.parse(readFileSync(d.paths.json, 'utf8')).earlierReports.map((e) => e.comparable), [false, false, true]);
});
