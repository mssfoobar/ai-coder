// The assessor's own machine stays out of a report: the checkout's
// absolute path and the home directory are replaced literally wherever the
// redaction walk reaches (G1), audit paths must be repository-relative (G2), a
// local remote is no remote (G3), errors name fields and never echo a draft's
// values (G4), and nothing but those literal paths is rewritten (G5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLE, finishReport, gitTree, normaliseRemote, redactReport, renderErrors } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { localPathScrubber, trackedPathIn } from '../../skills/agent-readiness/scripts/lib/redact.mjs';
import { auditPathErrors } from '../../skills/agent-readiness/scripts/lib/validate.mjs';
import { AUDIT, REPO_FILES, commit, complete, errorsOf, reportFor, scenario } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMAND = join(HERE, '..', '..', 'skills', 'agent-readiness', 'scripts', 'readiness.mjs');

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Every file under `dir`, recursively, as text. */
function textsUnder(dir) {
  const out = {};
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) Object.assign(out, textsUnder(path));
    else out[path] = readFileSync(path, 'utf8');
  }
  return out;
}

const backslashed = (p) => p.replaceAll('/', '\\');
/** The macOS spelling of a /tmp or /var path with or without its /private prefix. */
const otherPrivate = (p) => (p.startsWith('/private/') ? p.slice('/private'.length) : `/private${p}`);

// ── G1 and G5: the scrubber ─────────────────────────────────────────────────

test('the checkout path becomes repository-relative and the home prefix [HOME], in every spelling', () => {
  const top = '/Users/alice/work/repo';
  const scrub = localPathScrubber({ checkout: [top], home: ['/Users/alice'] });
  for (const [input, expected] of [
    [`${top}/svc/main.go`, 'svc/main.go'],
    [`see ${top}/README.md:3`, 'see README.md:3'],
    [top, '.'],
    [`in ${top}.`, 'in ./.'],
    [`"${top}"`, '"."'],
    [`${top}/`, './'],
    [`(see ${top}/)`, '(see ./)'],
    [`${backslashed(top)}\\svc\\main.go`, 'svc\\main.go'],
    ['/Users/alice/.ssh/config', '[HOME]/.ssh/config'],
    ['/Users/alice', '[HOME]'],
    ['\\Users\\alice\\notes.txt', '[HOME]\\notes.txt'],
    [`file://${top}/x`, 'file://x'],
    // Glued to a flag or a variable: still the whole path.
    [`-I${top}/inc`, '-Iinc'],
    [`-C${top}`, '-C.'],
    ['-L/Users/alice/lib', '-L[HOME]/lib'],
    ['PATH=/usr/bin:/Users/alice/bin', 'PATH=/usr/bin:[HOME]/bin'],
    // A diff line, an @file argument, a ~ or an escaped newline or tab before the path.
    [`+${top}/a`, '+a'],
    [`-${top}/a`, '-a'],
    ['+/Users/alice/.npmrc', '+[HOME]/.npmrc'],
    ['x\n-/Users/alice/.npmrc', 'x\n-[HOME]/.npmrc'],
    ['curl -d @/Users/alice/body.json', 'curl -d @[HOME]/body.json'],
    ['~/Users/alice/x', '~[HOME]/x'],
    [`"a\\n${top}/b\\t/Users/alice/c"`, '"a\\nb\\t[HOME]/c"'],
  ]) assert.equal(scrub(input), expected, input);
  // A path given with a trailing slash is the same path.
  assert.equal(localPathScrubber({ checkout: [`${top}/`], home: [] })(`${top}/a`), 'a');
  // macOS: /tmp and /var are /private/tmp and /private/var, in both directions.
  const tmpScrub = localPathScrubber({ checkout: ['/var/folders/x/repo'], home: ['/private/tmp/home'] });
  assert.equal(tmpScrub('/private/var/folders/x/repo/a /var/folders/x/repo/b'), 'a b');
  assert.equal(tmpScrub('/tmp/home/.npmrc /private/tmp/home/.npmrc'), '[HOME]/.npmrc [HOME]/.npmrc');
});

test('nothing but the literal checkout and home paths is rewritten, and scrubbing is idempotent', () => {
  const scrub = localPathScrubber({ checkout: ['/Users/alice/work/repo'], home: ['/Users/alice'] });
  for (const text of [
    'https://github.com/org/repo/blob/main/svc/main.go',
    'GET /api/v1/users/alice returns 200',
    'svc/main.go and ./web/src/a.ts',
    '/Users/bob/project/README.md',
    '/Users/alice2/x',
    '/Users/alice-old/x',
    '/home/alice/x',
    '/mnt/Users/alice/x',
    'mnt/data/Users/alice/x',
    // The first segment of a relative path or a host is not a flag the path is glued to.
    'data/Users/alice/x',
    './Users/alice/x',
    '_/Users/alice/a',
    'github.com/Users/alice/x',
    'localhost:8080/Users/alice/x',
    'https://host/Users/alice/x',
    'http://host:8080/Users/alice/x',
    'alice wrote the runbook',
    'C:\\Users\\bob\\x',
    // A name goes on past ASCII and through `~`, `+` and `@`; a word before the path is a word in any script.
    '/Users/alicé/x',
    '/Users/alice\u0301/x',
    '/Users/alice+old/x',
    '/Users/alice~/x',
    '/Users/alice@2/x',
    '/mnt/café/Users/alice/x',
    '/mnt/日本/Users/alice/x',
    // A `+ - @ ~` inside a word is part of the name before the path.
    '/mnt/a-/Users/alice/x',
    'a+/Users/alice/x',
    'user@/Users/alice/x',
    'x~/Users/alice/x',
    '--/Users/alice/x',
  ]) assert.equal(scrub(text), text, text);
  for (const suffix of ['~', '+x', '@2', 'é', '\u0301', '日']) assert.equal(scrub(`/Users/alice/work/repo${suffix}/x`), `[HOME]/work/repo${suffix}/x`, suffix);
  // A sibling of the checkout is not the checkout, though it is under the home directory.
  assert.equal(scrub('/Users/alice/work/repo2/x'), '[HOME]/work/repo2/x');
  assert.equal(scrub('/Users/alice/work/repo.git'), '[HOME]/work/repo.git');
  for (const text of ['/Users/alice/work/repo/a /Users/alice/b', '[HOME]/x and .', 'svc/a']) assert.equal(scrub(scrub(text)), scrub(text), text);
  const short = localPathScrubber({ checkout: ['/w/repo'], home: ['/root'] });
  for (const text of ['src/w/repo/a', './w/repo/a', '../w/repo/a', 'deploy/root/values.yaml', 'charts/root/x']) assert.equal(short(text), text, text);
  // A filesystem root or an empty path is never scrubbed.
  assert.equal(localPathScrubber({ checkout: ['/', ''], home: ['/'] })('/etc/hosts'), '/etc/hosts');
});

// The match is literal: a route spelled like a short checkout or home path is that path.
test('a route spelled like a short checkout or home path is rewritten too', () => {
  const scrub = localPathScrubber({ checkout: ['/app'], home: ['/root'] });
  for (const [input, expected] of [
    ['GET /app/settings returns 200', 'GET settings returns 200'],
    ['redirects to /app', 'redirects to .'],
    ['kubectl cp pod:/root/.kube', 'kubectl cp pod:[HOME]/.kube'],
    ['http://localhost:3000/app/x', 'http://localhost:3000/app/x'],
    ['src/app/x', 'src/app/x'],
  ]) assert.equal(scrub(input), expected, input);
});

test('a checkout inside its repository keeps one frame: the top level is the parent, not the checkout', () => {
  const scrub = localPathScrubber({ checkout: ['/srv/mono/sub', ['/srv/mono', '..']], home: [] });
  for (const [input, expected] of [
    ['/srv/mono/sub/README.md', 'README.md'],
    ['/srv/mono/README.md', '../README.md'],
    ['/srv/mono/other/x.txt', '../other/x.txt'],
    ['/srv/mono/sub', '.'],
    ['/srv/mono', '..'],
    ['in /srv/mono.', 'in ../.'],
    ['-I/srv/mono/inc', '-I../inc'],
  ]) assert.equal(scrub(input), expected, input);
  assert.equal(scrub(scrub('/srv/mono/a /srv/mono/sub/b')), '../a b', 'idempotent');
});

test('redactReport scrubs every string but the kept identifiers, after secret redaction', () => {
  const ctx = complete();
  const top = '/Users/alice/work/repo';
  const home = homedir();
  const v = ctx.report.verdicts[0];
  v.summary = `found ${top}/README.md and ${home}/.gitconfig password=hunter2xyz`;
  ctx.report.observations[0].evidence = [`${top}`];
  ctx.report.extra = { [`${top}/key`]: `${home}` };
  const once = redactReport(ctx.report, { checkout: [top] });
  const text = JSON.stringify(once);
  assert.ok(!text.includes(top) && !text.includes(home), text);
  assert.equal(once.verdicts[0].summary, 'found README.md and [HOME]/.gitconfig password=[REDACTED]');
  assert.deepEqual(once.observations[0].evidence, ['.']);
  assert.deepEqual(once.extra, { key: '[HOME]' });
  assert.deepEqual(redactReport(once, { checkout: [top] }), once, 'idempotent');
  // A credential whose value is a local path is redacted whole: secrets go first.
  v.summary = `token=${home}/abcSECRETdef and password=${top}/xyzSECRET`;
  assert.equal(redactReport(ctx.report, { checkout: [top] }).verdicts[0].summary, 'token=[REDACTED] and password=[REDACTED]');
});

// ── G2: audit paths ─────────────────────────────────────────────────────────

/** The `values` refused for `field`: an exclusion need not name a tracked path, so `nope` is refused for the other two only. */
const refusedFor = (field, values) => (field === 'exclusions' ? values.filter((v) => v !== 'nope') : values);

scenario('Audit path outside the checkout', (t) => {
  const repo = committedRepoFor(t);
  const outRoot = tempDir(t, 'readiness-out-');
  const bad = [repo, `${repo}/svc`, '~/repo', '../svc', 'svc/../svc', 'svc\\main.go', 'C:/svc', '\\\\host\\share', '', 'nope'];
  for (const field of ['roots', 'exclusions', 'developerAdded']) {
    for (const value of refusedFor(field, bad)) {
      const ctx = reportFor(repo);
      ctx.report.audit[field] = field === 'roots' ? [value] : ['svc', value];
      const index = field === 'roots' ? 0 : 1;
      const out = join(outRoot, `${field}-${bad.indexOf(value)}`);
      const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: out, repoRoot: repo });
      assert.equal(result.ok, false, `${field} ${JSON.stringify(value)} accepted`);
      const errors = result.errors.join('\n');
      assert.match(errors, new RegExp(`audit\\.${field}\\[${index}\\]`), errors);
      if (value) assert.ok(!errors.includes(value), `the error quotes the value: ${errors}`);
      assert.throws(() => readdirSync(out), 'nothing written');
    }
  }
  // validateReport checks them itself, not only finishReport.
  for (const field of ['roots', 'exclusions', 'developerAdded']) {
    for (const value of refusedFor(field, [`${repo}/svc`, '/Users/planted/x', '~/x', '../svc', 'nope'])) {
      const ctx = reportFor(repo);
      ctx.report.audit[field] = field === 'roots' ? [value] : ['svc', value];
      const errors = errorsOf(ctx);
      assert.match(errors, new RegExp(`audit\\.${field}\\[${field === 'roots' ? 0 : 1}\\]`), `${field} ${value}: ${errors}`);
      assert.ok(!errors.includes(value), `${field}: the error quotes the value: ${errors}`);
    }
  }
  // Refused by their shape alone, though each names a tracked file.
  const odd = tempDir(t, 'readiness-odd-');
  execFileSync('git', ['init', '-q'], { cwd: odd });
  commit(odd, { ...REPO_FILES, 'a\\b': 'x\n', '~x/f': 'x\n', 'C:x': 'x\n' }, 'first');
  for (const value of ['a\\b', '~x', '~x/f', 'C:x']) {
    assert.ok(trackedPathIn(gitTree(odd))(value), `${value} is tracked`);
    for (const field of ['roots', 'exclusions', 'developerAdded']) {
      const at = new RegExp(`audit\\.${field}\\[${field === 'roots' ? 0 : 1}\\] must be a repository-relative path`);
      const ctx = reportFor(odd);
      ctx.report.audit[field] = field === 'roots' ? [value] : ['svc', value];
      assert.match(errorsOf(ctx), at, `${field} ${value}`);
      const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: join(outRoot, 'odd'), repoRoot: odd });
      assert.equal(result.ok, false, `${field} ${value} accepted`);
      assert.match(result.errors.join('\n'), at);
    }
  }
  // Accepted as today: the checkout, ./x, x/ and a tracked file.
  for (const roots of [['.'], ['./svc'], ['svc/'], ['README.md']]) {
    const ctx = reportFor(repo);
    ctx.report.audit.roots = roots;
    assert.doesNotMatch(errorsOf(ctx), /audit\.roots/, JSON.stringify(roots));
  }
});

// Assessors exclude untracked directories (node_modules, dist, .venv): an
// exclusion is checked for its repository-relative shape only, and written as given.
scenario('Untracked exclusion', (t) => {
  const repo = committedRepoFor(t);
  const outRoot = tempDir(t, 'readiness-out-');
  const exclusions = ['node_modules', './dist/', '.venv', 'build/out'];
  const ctx = reportFor(repo);
  ctx.report.audit.exclusions = exclusions;
  assert.doesNotMatch(errorsOf(ctx), /audit\.exclusions/);
  const result = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: join(outRoot, 'ok'), repoRoot: repo });
  assert.equal(result.ok, true, result.errors?.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(result.paths.json, 'utf8')).audit.exclusions, exclusions);
  // The shape check still applies to an exclusion, tracked or not.
  for (const value of ['/abs', '~/x', '../x', 'node_modules/../x', 'C:/x', 'a\\b', '']) {
    const bad = reportFor(repo);
    bad.report.audit.exclusions = ['node_modules', value];
    assert.match(errorsOf(bad), /audit\.exclusions\[1\] must be a repository-relative path/, JSON.stringify(value));
  }
  // The other two fields still require a tracked path.
  for (const field of ['roots', 'developerAdded']) {
    const bad = reportFor(repo);
    bad.report.audit[field] = field === 'roots' ? ['node_modules'] : ['svc', 'node_modules'];
    assert.match(errorsOf(bad), new RegExp(`audit\\.${field}\\[${field === 'roots' ? 0 : 1}\\] names no tracked`));
  }
  // A secret-shaped untracked exclusion is redacted, and what is written still has the shape.
  const secret = reportFor(repo);
  secret.report.audit.exclusions = ['vendor/password=hunter2xyz'];
  const written = finishReport({ draft: secret.report, table: TABLE, tree: secret.tree, outDir: join(outRoot, 'secret'), repoRoot: repo });
  assert.equal(written.ok, true, written.errors?.join('\n'));
  const [entry] = JSON.parse(readFileSync(written.paths.json, 'utf8')).audit.exclusions;
  assert.ok(!entry.includes('hunter2xyz'), entry);
  assert.equal(auditPathErrors({ exclusions: [entry] }, secret.tree).length, 0, entry);
});

// A POSIX-absolute value is refused as one, whatever it names: `/` would otherwise read as the checkout.
test('a POSIX-absolute audit path is refused as absolute', (t) => {
  const repo = committedRepoFor(t);
  for (const field of ['roots', 'exclusions', 'developerAdded']) {
    for (const value of ['/', '//', '/svc']) {
      const ctx = reportFor(repo);
      ctx.report.audit[field] = field === 'roots' ? [value] : ['svc', value];
      assert.match(errorsOf(ctx), new RegExp(`audit\\.${field}\\[${field === 'roots' ? 0 : 1}\\] must be a repository-relative path`), `${field} ${value}`);
    }
  }
});

// ── G3: local remotes ───────────────────────────────────────────────────────

test('a local path, a file: URL, a remote helper or another scheme is no remote', () => {
  for (const url of ['/srv/git/repo.git', '../repo', 'repo', './repo', 'C:\\git\\repo.git', 'C:/git/repo.git', 'file:///srv/git/repo.git', 'file:/srv/git/repo', 'FILE:///x/y', 'ext::ssh -i key host %S repo', 'fd::3', 'ftp://host/org/repo', 'rsync://host/org/repo', 'foo://host/org/repo', '\\\\server\\share\\repo', 'ssh:///srv/repo', 'git:///srv/repo', 'https:///x', 'ssh://:22/srv/repo', 'ssh://git@/srv/repo', '/x/a@bc:/y/r', './a@bc:x', 'a/b@host:repo', '/srv/mirrors/team@host:/Users/alice/repo.git']) {
    assert.equal(normaliseRemote(url), null, url);
  }
  for (const [url, expected] of [
    ['https://github.com/org/repo.git', 'github.com/org/repo'],
    ['HTTP://host/org/repo', 'host/org/repo'],
    ['ssh://git@host:2222/org/repo.git', 'host:2222/org/repo'],
    ['git://host/org/repo', 'host/org/repo'],
    ['git@github.com:org/repo.git', 'github.com/org/repo'],
    ['https://[::1]:8443/org/repo', '[::1]:8443/org/repo'],
  ]) assert.equal(normaliseRemote(url), expected, url);
});

scenario('Remote that is a local path', (t) => {
  const repo = committedRepoFor(t);
  const root = execFileSync('git', ['rev-list', '--max-parents=0', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  for (const url of [`file://${repo}-elsewhere`, `ssh://${repo}`, `${repo}-elsewhere`, '../elsewhere', 'ext::sh -c true']) {
    execFileSync('git', ['remote', 'add', 'origin', url], { cwd: repo });
    const { repository } = gitTree(repo);
    assert.equal(repository.basis, 'root-commit', url);
    assert.equal(repository.remote, null, url);
    assert.equal(repository.id, gitTree(repo).repository.id);
    assert.ok(root.length > 0);
    execFileSync('git', ['remote', 'remove', 'origin'], { cwd: repo });
  }
});

// ── G4: errors name fields, never values ────────────────────────────────────

test('validation errors name the field and never echo a value from the draft', () => {
  const PLANT = '/Users/planted/PLANTEDvalue';
  const mutations = {
    'unknown criterion': (r) => { r.verdicts[0].criterion = PLANT; },
    'unknown application': (r) => { r.verdicts.find((v) => v.app).app = PLANT; },
    'unknown application with a bad result': (r) => { const v = r.verdicts.find((x) => x.app); v.app = PLANT; v.result = 'BOGUS'; },
    'unknown application with no summary': (r) => { const v = r.verdicts.find((x) => x.app); v.app = PLANT; v.summary = ''; },
    'unknown application with an unknown disjunct': (r) => { const v = r.verdicts.find((x) => x.app && x.disjuncts?.length); v.app = PLANT; v.disjuncts[0].id = 'nope'; },
    'unknown criterion with a bad result': (r) => { r.verdicts[0].criterion = PLANT; r.verdicts[0].result = 'BOGUS'; },
    'unknown disjunct': (r) => { r.verdicts[0].disjuncts[0].id = PLANT; },
    'finding system': (r) => { r.verdicts[0].disjuncts[0].system = PLANT; },
    'unknown override': (r) => { const v = r.verdicts.find((x) => x.result === 'PASS'); v.result = 'FAIL'; v.overrides = [PLANT]; },
    'skip kind': (r) => { skipped(r).skip.kind = PLANT; },
    'skip system': (r) => { skipped(r).skip.system = PLANT; },
    'unknown observation': (r) => { r.observations.push({ id: PLANT, evidence: ['x'] }); },
    'observation with a verdict': (r) => { r.observations[0].result = PLANT; r.observations[0].id = r.observations[0].id; },
    'observation with a verdict and a planted id': (r) => { r.observations[0].id = PLANT; r.observations[0].result = 'PASS'; },
    'verdict disjuncts shape': (r) => { r.verdicts[0].criterion = PLANT; r.verdicts[0].app = PLANT; r.verdicts[0].disjuncts = 'x'; },
    'verdict overrides shape': (r) => { r.verdicts[0].criterion = PLANT; r.verdicts[0].app = PLANT; r.verdicts[0].overrides = 'x'; },
    'verdict skip shape': (r) => { r.verdicts[0].criterion = PLANT; r.verdicts[0].app = PLANT; r.verdicts[0].skip = 'x'; },
    'named application': (r) => { r.named = [PLANT]; },
    'sample size': (r) => { r.sampleSize = PLANT; },
    'inventory id': (r) => { r.inventory.push({ ...r.inventory[0], id: PLANT }); },
    'inventory field': (r) => { r.inventory[0].stack = PLANT; },
    'history': (r) => { r.history = { full: false, reason: PLANT }; },
    'repository': (r) => { r.repository = { id: PLANT, basis: 'remote', remote: PLANT }; },
    'revision': (r) => { r.revision = { commit: PLANT, clean: true }; },
    'table version': (r) => { r.tableVersion = PLANT; },
    'score axis': (r) => { r.scores[PLANT] = {}; },
    'proposal': (r) => { r.proposals = [{ criterion: PLANT, app: PLANT, moves: [PLANT], kind: PLANT, summary: 's', acceptance: 'a', effort: 'small', requiresReview: false }]; },
    'proposal moves': (r) => { r.verdicts.find((v) => v.app === 'web').result = 'FAIL'; r.proposals = [{ criterion: r.verdicts.find((v) => v.app === 'web').criterion, moves: [PLANT, PLANT], kind: 'document', summary: `${PLANT} 2 apps`, acceptance: 'a', effort: 'small', requiresReview: false }]; },
    'audit root': (r) => { r.audit.roots = [PLANT]; },
    'provenance hash': (r) => { r.reportId = '00000000-0000-4000-8000-000000000001'; r.provenance = { skill: { name: 'n', version: 'v' }, table: { sha256: PLANT }, generator: 'finishReport', run: {} }; },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const ctx = complete({ audit: AUDIT });
    mutate(ctx.report);
    const errors = errorsOf(ctx);
    assert.notEqual(errors, '', `${name}: control, the mutation is an error`);
    assert.ok(!errors.includes('PLANTED'), `${name} echoes the value: ${errors}`);
  }
  const ctx = complete();
  ctx.report.run = { [PLANT]: 'x' };
  const finished = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: join(tmpdir(), 'readiness-never-written') });
  assert.equal(finished.ok, false);
  assert.ok(!finished.errors.join('\n').includes('PLANTED'), finished.errors.join('\n'));
});

test('render errors name the field and never echo a value from the report', () => {
  const PLANT = '/opt/ci/checkout/PLANTEDvalue';
  const hostile = { schemaVersion: PLANT, tableVersion: PLANT, provenance: { table: { sha256: PLANT } }, scores: { general: { level: 1, rate: {}, pass: 0, fail: 0, criteria: { [PLANT]: 1 }, categories: {}, tags: {}, skips: [], couldNotCheck: [] } } };
  const errors = renderErrors(hostile, TABLE).join('\n');
  assert.match(errors, /schemaVersion/, 'control: the schema version is an error');
  assert.match(errors, /scores\.general\.criteria/, 'control: the criterion score is an error');
  assert.ok(!errors.includes('PLANTED'), errors);
});

test('a secret-named criterion is named intact in its errors', () => {
  assert.ok(TABLE.criteria.some((c) => c.id === 'secrets_kept_out'), 'fixture: the table has a criterion named for secrets');
  for (const id of TABLE.criteria.filter((c) => /secret/.test(c.id)).map((c) => c.id)) {
    const ctx = complete();
    ctx.report.verdicts.find((v) => v.criterion === id).result = 'BOGUS';
    const finished = finishReport({ draft: ctx.report, table: TABLE, tree: ctx.tree, outDir: join(tmpdir(), 'readiness-never-written') });
    const errors = finished.errors.join('\n');
    assert.match(errors, new RegExp(`${id}\\b.*result must be PASS, FAIL or SKIP`), errors);
    assert.ok(!errors.includes('[REDACTED]'), errors);
  }
});

/** Runs `fn` with HOME (and so os.homedir()) set to `home`. */
function withHome(home, fn) {
  const saved = process.env.HOME;
  process.env.HOME = home;
  try { return fn(); } finally { process.env.HOME = saved; }
}

test('finishReport returns no checkout or home path in an error or warning', (t) => {
  const repo = committedRepoFor(t);
  const home = tempDir(t, 'readiness-fhome-');
  // An error: the output directory is under a tracked file of the checkout.
  const failed = withHome(home, () => finishReport({ ...reportFor(repo), draft: reportFor(repo).report, outDir: join(repo, 'README.md', 'out'), repoRoot: repo }));
  assert.equal(failed.ok, false);
  const errors = failed.errors.join('\n');
  assert.match(errors, /README\.md/, errors);
  for (const p of [repo, realpathSync(repo)]) assert.ok(!errors.includes(p), errors);
  // A warning: the index cannot be renamed into place under the home directory.
  const out = join(home, 'reports');
  const fs = { ...nodeFs, renameSync: (from, to) => { if (/index\.(json|html)$/.test(to)) throw new Error(`EACCES: permission denied, rename '${from}' -> '${to}'`); return nodeFs.renameSync(from, to); } };
  const ok = withHome(home, () => finishReport({ ...reportFor(repo), draft: reportFor(repo).report, outDir: out, repoRoot: repo, fs }));
  assert.equal(ok.ok, true, ok.errors?.join('\n'));
  const warnings = ok.warnings.join('\n');
  assert.match(warnings, /\[HOME\]\/reports/, warnings);
  for (const p of [home, realpathSync(home)]) assert.ok(!warnings.includes(p), warnings);
});

// ── end to end ──────────────────────────────────────────────────────────────

scenario('No local path of the assessor in any written file or printed line', (t) => {
  // The home directory and the checkout are each reached through a symlink, and
  // the checkout is outside the home directory: the as-given and resolved
  // spellings differ, and the home replacement cannot hide the checkout's.
  const base = tempDir(t, 'readiness-home-');
  const realHomeDir = join(base, 'users', 'alice');
  const home = join(base, 'home-alice');
  mkdirSync(realHomeDir, { recursive: true });
  symlinkSync(realHomeDir, home);
  const realRepoDir = join(base, 'srv', 'checkout', 'repo');
  const repo = join(base, 'repo-link');
  mkdirSync(realRepoDir, { recursive: true });
  symlinkSync(realRepoDir, repo);
  execFileSync('git', ['init', '-q'], { cwd: realRepoDir });
  commit(realRepoDir, REPO_FILES, 'first');
  execFileSync('git', ['remote', 'add', 'origin', `file://${repo}`], { cwd: realRepoDir });
  const real = realpathSync(repo);
  const realHome = realpathSync(home);
  const spellings = [...new Set([repo, real, `${repo}/`, backslashed(repo), backslashed(real), otherPrivate(repo), otherPrivate(real), home, realHome, backslashed(home), otherPrivate(home), otherPrivate(realHome)])];
  const forbidden = [...new Set([repo, real, home, realHome, backslashed(repo), backslashed(real), backslashed(home), backslashed(realHome)])];
  const planted = [...spellings.map((s, i) => `${s}/file${i}.txt`), `-I${repo}/inc`, `-C${real}`, `-L${home}/lib`, `+${repo}/a`, `-${real}/a`, `+${home}/.npmrc`, `-${realHome}/.npmrc`, `@${home}/body.json`, `\\n${repo}/b`].join(' ');

  const ctx = reportFor(repo);
  assert.equal(ctx.tree.repository.basis, 'root-commit', 'a file:// origin is no remote');
  const draft = ctx.report;
  draft.verdicts.forEach((v) => {
    v.summary = `see ${planted}`;
    for (const d of v.disjuncts ?? []) if (d.found !== 'not checked') d.found = `${d.found} at ${planted}`;
    for (const d of v.checked ?? []) d.found = `${d.found} at ${planted}`;
  });
  draft.observations.forEach((o) => { o.evidence = [planted, repo, home]; });
  const failed = draft.verdicts.find((v) => v.result === 'FAIL');
  draft.proposals = [{ criterion: failed.criterion, ...(failed.app === null ? {} : { moves: [failed.app] }), kind: 'practice', summary: planted, acceptance: planted, effort: 'small', requiresReview: false }];
  draft.audit.verification = { scope: planted };
  draft.run = { harness: planted, model: home };

  const run = (args, cwd = base) => spawnSync(process.execPath, [COMMAND, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  const assertClean = (label, text) => {
    for (const p of forbidden) assert.ok(!text.includes(p), `${label} contains ${p}:\n${text}`);
  };

  // A draft that is not JSON: its text is not quoted back.
  const broken = join(home, 'drafts', 'broken.json');
  mkdirSync(dirname(broken), { recursive: true });
  writeFileSync(broken, `{"summary": "PLANTEDdraft ${repo}`);
  const brokenOut = join(home, 'reports-broken');
  const nojson = run(['report', broken, '--repo', repo, '--out', brokenOut]);
  assert.equal(nojson.status, 1, nojson.stderr);
  assert.match(nojson.stderr, /not valid JSON/);
  assert.ok(!nojson.stderr.includes('PLANTED'), nojson.stderr);
  assertClean('stderr of the broken draft', nojson.stdout + nojson.stderr);
  assert.throws(() => readdirSync(brokenOut), 'nothing written');

  // A --repo that is not a git repository: the error does not print its path.
  const notGit = join(home, 'notgit');
  mkdirSync(notGit);
  const notGitOut = join(home, 'reports-notgit');
  const nogit = run(['report', broken, '--repo', notGit, '--out', notGitOut]);
  assert.equal(nogit.status, 1, nogit.stderr);
  assert.match(nogit.stderr, /as a git repository/);
  assertClean('output for a --repo that is not a git repository', nogit.stdout + nogit.stderr);
  assert.throws(() => readdirSync(notGitOut), 'nothing written');

  // A rejected run: an absolute audit root.
  const rejected = join(home, 'drafts', 'rejected.json');
  writeFileSync(rejected, JSON.stringify({ ...draft, audit: { ...draft.audit, roots: [repo] } }));
  const rejectedOut = join(home, 'reports-rejected');
  const no = run(['report', rejected, '--repo', repo, '--out', rejectedOut]);
  assert.equal(no.status, 1, no.stderr);
  assert.match(no.stderr, /audit\.roots\[0\]/);
  assertClean('stdout of the rejected run', no.stdout);
  assertClean('stderr of the rejected run', no.stderr);
  assert.throws(() => readdirSync(rejectedOut), 'nothing written');

  // A valid run, its output directory under the home directory.
  const valid = join(home, 'drafts', 'valid.json');
  writeFileSync(valid, JSON.stringify(draft));
  const out = join(home, 'reports');
  const ok = run(['report', valid, '--repo', repo, '--out', out]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^html: \[HOME\]\/reports\/readiness-[^/]+\/readiness\.html$/m);
  assertClean('stdout', ok.stdout);
  assertClean('stderr', ok.stderr);
  const files = textsUnder(out);
  assert.ok(Object.keys(files).some((f) => f.endsWith('readiness.html')) && Object.keys(files).some((f) => f.endsWith('index.json')));
  for (const [file, text] of Object.entries(files)) assertClean(file, text);
  const json = JSON.parse(Object.entries(files).find(([f]) => f.endsWith('readiness.json'))[1]);
  assert.equal(json.repository.remote, null);
  assert.equal(json.observations[0].evidence[1], '.');
  assert.equal(json.observations[0].evidence[2], '[HOME]');
  assert.match(json.verdicts[0].summary, /^see file0\.txt file1\.txt /);

  // The index is rebuilt from earlier reports, which a release before 0.18.1 may have written with local paths.
  const earlierPath = Object.keys(files).find((f) => f.endsWith('readiness.json'));
  writeFileSync(earlierPath, JSON.stringify({ ...json, repository: { ...json.repository, remote: `${home}/mirror/repo` }, tableVersion: `${real}/x` }));
  const again = run(['report', valid, '--repo', repo, '--out', out]);
  assert.equal(again.status, 0, again.stderr);
  // Every file the second run wrote, the new report's history included; only the planted earlier file holds the paths.
  for (const [file, text] of Object.entries(textsUnder(out))) if (file !== earlierPath) assertClean(`again ${file}`, text);
  const index = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8'));
  assert.deepEqual(index.map((e) => [e.repository?.remote ?? null, e.tableVersion]), [['[HOME]/mirror/repo', 'x'], [null, json.tableVersion]]);

  // Re-rendering prints no local path either: not under the home directory, and
  // not from inside the checkout, outside it, with a relative --out.
  const reportJson = Object.keys(files).find((f) => f.endsWith('readiness.json'));
  // The renderings it writes lose the renderer's home directory, planted in a free-text field.
  const homeReport = join(base, 'home-report.json');
  writeFileSync(homeReport, JSON.stringify({ ...json, verdicts: json.verdicts.map((v, i) => (i ? v : { ...v, summary: `see ${home}/x.go and ${realHome}/y.go` })) }));
  const rendered = run(['render', homeReport, '--out', join(home, 'rendered')]);
  assert.equal(rendered.status, 0, rendered.stderr);
  assertClean('render stdout', rendered.stdout);
  const renderings = textsUnder(join(home, 'rendered'));
  assert.equal(Object.keys(renderings).length, 2);
  for (const [file, text] of Object.entries(renderings)) {
    assert.match(text, /HOME\\?\]\/x\.go/, file);
    assertClean(file, text);
  }
  // A rendering that cannot be written names the --out as given, not its absolute path.
  const readOnly = join(realRepoDir, 'ro');
  mkdirSync(readOnly);
  chmodSync(readOnly, 0o555);
  const unwritable = run(['render', reportJson, '--out', 'ro/x'], realRepoDir);
  chmodSync(readOnly, 0o755);
  assert.equal(unwritable.status, 1, unwritable.stderr);
  assert.match(unwritable.stderr, /writing the rendering failed/);
  assertClean('render stderr for an unwritable --out', unwritable.stdout + unwritable.stderr);
  const relative = run(['render', reportJson, '--out', 'rendered'], realRepoDir);
  assert.equal(relative.status, 0, relative.stderr);
  assert.deepEqual(relative.stdout.trim().split('\n'), ['markdown: rendered/readiness.md', 'html: rendered/readiness.html']);
  assertClean('render stdout in the checkout', relative.stdout + relative.stderr);

  // A hostile earlier report: render names what is wrong, not what it says.
  const hostile = { ...json, schemaVersion: `9.0 ${planted} PLANTED`, tableVersion: `${real} PLANTED`, provenance: { ...json.provenance, table: { sha256: `${realHome} PLANTED` } } };
  hostile.scores.general.criteria = { [`${real} PLANTED`]: 1 };
  const hostilePath = join(base, 'hostile.json');
  writeFileSync(hostilePath, JSON.stringify(hostile));
  const refused = run(['render', hostilePath, '--out', 'refused'], realRepoDir);
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /schemaVersion/);
  assert.ok(!refused.stderr.includes('PLANTED'), refused.stderr);
  assertClean('render stderr for a hostile report', refused.stdout + refused.stderr);
});

test('a checkout given as a subdirectory of its repository has its top level scrubbed too', (t) => {
  // --repo names a directory inside the repository, which is outside the home
  // directory: the repository's top level is the checkout's too.
  const base = tempDir(t, 'readiness-sub-');
  const home = join(base, 'home');
  mkdirSync(home);
  const top = join(base, 'srv', 'mono');
  mkdirSync(top, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: top });
  commit(top, { ...Object.fromEntries(Object.entries(REPO_FILES).map(([k, v]) => [`sub/${k}`, v])), 'other/x.txt': 'x\n' }, 'first');
  const sub = join(top, 'sub');
  const realTop = realpathSync(top);
  const draft = reportFor(sub).report;
  for (const v of draft.verdicts) v.summary = `see ${top}/other/x.txt ${realTop}/other/x.txt -I${top}/inc`;
  const draftPath = join(base, 'draft.json');
  writeFileSync(draftPath, JSON.stringify(draft));
  // One output directory outside the repository, one inside its top level but not the checkout.
  for (const out of [join(base, 'out'), join(top, 'reports')]) {
    const ok = spawnSync(process.execPath, [COMMAND, 'report', draftPath, '--repo', sub, '--out', out], { cwd: base, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    assert.equal(ok.status, 0, ok.stderr);
    const texts = { stdout: ok.stdout, stderr: ok.stderr, ...textsUnder(out) };
    for (const [label, text] of Object.entries(texts)) for (const p of new Set([top, realTop])) assert.ok(!text.includes(p), `${label} contains ${p}:\n${text}`);
    // Paths are relative to the checkout: its repository's top level is its parent.
    const json = JSON.parse(Object.entries(texts).find(([f]) => f.endsWith('readiness.json'))[1]);
    assert.equal(json.verdicts[0].summary, 'see ../other/x.txt ../other/x.txt -I../inc');
  }
  assert.match(spawnSync(process.execPath, [COMMAND, 'report', draftPath, '--repo', sub, '--out', join(top, 'reports')], { cwd: base, encoding: 'utf8', env: { ...process.env, HOME: home } }).stdout, /^html: \.\.\/reports\/readiness-[^/]+\/readiness\.html$/m);
  // A draft under the top level that cannot be read: the error names it relative to the checkout too.
  for (const [name, text, message] of [['bad.json', '{bad', /not valid JSON/], ['arr.json', '[1]', /does not hold a JSON object/]]) {
    const bad = join(top, name);
    writeFileSync(bad, text);
    const failed = spawnSync(process.execPath, [COMMAND, 'report', bad, '--repo', sub, '--out', join(base, `out-${name}`)], { cwd: base, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, message);
    assert.match(failed.stderr, new RegExp(`\\.\\./${name.replace('.', '\\.')}`), failed.stderr);
    for (const p of new Set([top, realTop])) assert.ok(!(failed.stdout + failed.stderr).includes(p), `${name} prints ${p}:\n${failed.stderr}`);
  }
});

/** A verdict skipped for unreachability. */
const skipped = (r) => r.verdicts.find((v) => v.result === 'SKIP' && v.skip.kind === 'unreachability');

function committedRepoFor(t) {
  const repo = tempDir(t, 'readiness-local-');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  commit(repo, REPO_FILES, 'first');
  return repo;
}
