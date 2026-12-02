// Safety tests carried over from the first design (redaction, escaping) and the
// tree reader's defences. Scenario tests live in readiness.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeMechanics, displayScore, gitTree, redactSecrets, renderMarkdown, scopeTree } from '../../skills/agent-readiness/scripts/readiness.mjs';
import {
  AUDIT,
  BASE,
  DECLARED,
  FORGE,
  TRACKER,
  assertValid,
  committedRepo,
  complete,
  crit,
  errorsOf,
  escape,
  fail,
  find,
  firstWith,
  gitRepo,
  memTree,
  pass,
  reachable,
  rescore,
  skip,
  asFinished,
} from './helpers.mjs';

// ── Carried over from the first design: redaction and escaping ──────────────

function hostileReport(found) {
  const ctx = complete();
  const v = find(ctx.report, 'pr_templates');
  fail(v, crit('pr_templates'));
  v.disjuncts[0].found = found;
  rescore(ctx);
  return renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table });
}

test('markdown escaping neutralises every table-breaking character', () => {
  const row = hostileReport('ok | PASS | forged cell pipe | backtick ` bracket [x] paren (y) bang ! backslash \\ lt < gt > amp & star * tilde ~ done').split('\n').find((l) => l.includes('forged cell'));
  assert.ok(row, 'expected the hostile excerpt to be rendered');
  // Exactly the delimiters the renderer wrote for a five-column row.
  assert.equal(row.match(/(?<!\\)\|/g).length, 6);
  for (const [name, escaped] of [
    ['pipe', '\\|'], ['backtick', '\\`'], ['open bracket', '\\['], ['close bracket', '\\]'],
    ['open paren', '\\('], ['close paren', '\\)'], ['bang', '\\!'], ['backslash', '\\\\'],
    ['less-than', '&lt;'], ['greater-than', '&gt;'], ['ampersand', 'amp &amp; star'], ['star', '\\*'], ['tilde', '\\~'],
  ]) assert.ok(row.includes(escaped), `${name} must be escaped in the table cell`);
  assert.ok(!row.includes('&amp;lt;'), 'an escaped < is not escaped twice');
});

test('ampersand and lone carriage return are escaped in table cells', () => {
  const rows = hostileReport('a & b\rforged | row').split(/\r\n|\r|\n/).filter((l) => l.includes('forged'));
  assert.equal(rows.length, 1, 'a lone CR must not split the cell across lines');
  assert.ok(rows[0].includes('a &amp; b'), rows[0]);
});

test('redaction removes every secret shape it claims to handle', () => {
  const cases = [
    ['PEM block', '-----BEGIN RSA PRIVATE KEY-----\nMIIEpQIBAAKC\n-----END RSA PRIVATE KEY-----', 'MIIEpQIBAAKC'],
    // nosemgrep: generic.secrets.security.detected-jwt-token.detected-jwt-token -- invented
    // token, not a credential: the header/payload decode to {"alg":"HS256"} and {"sub":"123"}
    // and the signature is the public RFC 7515 example.
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'], // nosemgrep: generic.secrets.security.detected-jwt-token.detected-jwt-token
    ['password assignment', 'password=hunter2correct', 'hunter2correct'],
    ['api_key assignment', 'api_key: zzzz-not-a-real-key-0000', 'zzzz-not-a-real-key-0000'],
    // nosemgrep: semgrep.rules.aoh.secrets.github-personal-access-token -- GitHub's own
    // published documentation example, not a live token.
    ['underscore token', 'ghp_16C7e42F292c6912E7710c838347Ae178B4a', '16C7e42F292c6912E7710c838347Ae178B4a'], // nosemgrep: semgrep.rules.aoh.secrets.github-personal-access-token
    ['anthropic key', 'sk-ant-api03-abcdefghijklmnopqrstuv', 'abcdefghijklmnopqrstuv'],
    ['openai project key', 'sk-proj-abcdefghijklmnopqrstuv', 'abcdefghijklmnopqrstuv'],
  ];
  for (const [name, input, secret] of cases) assert.doesNotMatch(redactSecrets(input), new RegExp(escape(secret)), `${name} must be redacted`);
});

test('redaction covers the excerpt shapes a real repository produces', () => {
  for (const [input, secret] of [
    ['{"password": "hunter2correct"}', 'hunter2correct'],
    ['{"token":"abc123def456ghi"}', 'abc123def456ghi'],
    ["{'api_key': 'single-quoted-value'}", 'single-quoted-value'],
    ['AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCY', 'wJalrXUtnFEMI'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
    ['postgres://svc:s3cr3tpw@db:5432/app', 's3cr3tpw'],
    ['Authorization: Bearer abcdef0123456789abcdef', 'abcdef0123456789abcdef'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA3Tz2mr7', 'MIIEowIBAAKCAQEA'],
  ]) assert.doesNotMatch(redactSecrets(input), new RegExp(secret), `must redact: ${input.slice(0, 40)}`);
  assert.match(redactSecrets('the token rotation policy is documented'), /token rotation policy/);
});

test('redaction rules hold at their length boundaries', () => {
  assert.doesNotMatch(redactSecrets('ghp_abcdefghijkl'), /abcdefghijkl/, '12 chars must redact');
  assert.doesNotMatch(redactSecrets('sk-ant-abcdefghijkl'), /abcdefghijkl/, '12 chars must redact');
  assert.doesNotMatch(redactSecrets('AKIAIOSFODNN7EXAMPLE'), /AKIAIOSFODNN7EXAMPLE/, 'exactly 16 after AKIA');
  assert.doesNotMatch(redactSecrets('Bearer abcdefghijkl'), /abcdefghijkl/, '12 chars must redact');
  assert.match(redactSecrets('AKIASHORT'), /AKIASHORT/);
  assert.match(redactSecrets('Bearer short'), /Bearer short/);
});

test('rendered reports redact secrets found in evidence', () => {
  assert.doesNotMatch(hostileReport('config has password=hunter2correct'), /hunter2correct/);
});

test('scoped trees drop paths outside every root', () => {
  const tree = scopeTree(memTree({ 'a/x.go': '1', 'b/y.go': '2' }), { roots: ['a'], exclusions: [] });
  assert.deepEqual(tree.files, ['a/x.go']);
  assert.equal(tree.read('b/y.go'), null);
});

test('rendering a report finished against another criteria table shows it by identifier only', () => {
  const ctx = complete();
  const report = asFinished(ctx.report, ctx.table);
  report.provenance.table.sha256 = '0'.repeat(64);
  const md = renderMarkdown(report, { table: ctx.table });
  assert.ok(md.includes('shown by identifier only'), 'the note');
  assert.equal(md.includes(crit('pr_templates').title), false, 'no wording from this table');
});


test('unreachability skips record the in-tree disjuncts they checked', () => {
  const c = crit('agent_sandboxing');
  assert.equal(c.skip.kind, 'unreachability');
  assert.ok(c.disjuncts.some((d) => d.where === 'in-tree') && c.disjuncts.some((d) => d.where === 'hosted'), 'fixture: ways in the repository and on the forge');
  const ctx = complete({ audit: AUDIT });
  const v = find(ctx.report, c.id);
  skip(v, c);
  rescore(ctx);
  assertValid(ctx);
  v.checked = [];
  assert.match(errorsOf(ctx), /does not record in-tree disjunct/);
  skip(v, c);
  v.checked[0].holds = true;
  assert.match(errorsOf(ctx), /holds, so the criterion passes rather than skips/);
  skip(v, c);
  v.checked.push({ id: 'pr_templates.d1', holds: false, found: 'absent' });
  assert.match(errorsOf(ctx), /agent_sandboxing \(repository\): checked\[\d\] is not a disjunct of agent_sandboxing/);
});

test('scores round half-up on the exact ratio, not a float', () => {
  // 29 / 2000 is exactly 1.45%; as a float 0.0145 * 100 is 1.4499…, which toFixed(1) rounds down.
  assert.equal(displayScore(29, 1971), '1.5%');
  assert.equal(displayScore(37, 1), '97.4%');
  assert.equal(displayScore(0, 3), '0.0%');
  assert.equal(displayScore(0, 0), null);
});

test('the tree reader ignores inherited git environment and global config', () => {
  const repo = gitRepo({ 'a.txt': 'x' });
  const other = gitRepo({ 'b.txt': 'y' });
  const marker = join(repo, 'GLOBAL-PWNED');
  const globalConfig = join(other, 'evil.gitconfig');
  writeFileSync(globalConfig, `[core]\n\tfsmonitor = touch '${marker}'; false\n`);
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
  try {
    execFileSync('git', ['add', 'a.txt'], { cwd: repo });
    execFileSync('git', ['add', 'b.txt'], { cwd: other });
    process.env.GIT_DIR = join(other, '.git');
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    assert.deepEqual(gitTree(repo).files, ['a.txt'], 'GIT_DIR from the environment must not redirect the read');
    assert.equal(existsSync(marker), false, 'a global config must not be loaded');
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(repo, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test('reading the revision runs no filter driver, from the tree or from .git/info/attributes', () => {
  const repo = committedRepo({ '.gitattributes': 'a.txt filter=tracked\nc.txt filter=in.cluded\n', 'a.txt': 'x\n', 'b.txt': 'y\n', 'c.txt': 'z\n' });
  const marker = join(repo, 'FILTER-PWNED');
  const arm = (name) => execFileSync('git', ['config', `filter.${name}.clean`, `sh -c 'echo ${name} >> "${marker}"; cat'`], { cwd: repo });
  // Stat-dirty without a content change: what makes `git status` run a clean filter.
  const touch = () => { const later = new Date(Date.now() + 60_000); for (const f of ['a.txt', 'b.txt', 'c.txt']) utimesSync(join(repo, f), later, later); };
  try {
    arm('tracked');
    arm('info');
    // A dotted driver name, defined in an included file rather than .git/config itself.
    writeFileSync(join(repo, '.git', 'extra.cfg'), `[filter "in.cluded"]\n\tclean = "sh -c 'echo included >> \\"${marker}\\"; cat'"\n`);
    execFileSync('git', ['config', 'include.path', 'extra.cfg'], { cwd: repo });
    mkdirSync(join(repo, '.git', 'info'), { recursive: true });
    writeFileSync(join(repo, '.git', 'info', 'attributes'), 'b.txt filter=info\n');
    touch();
    execFileSync('git', ['status', '--porcelain'], { cwd: repo });
    assert.deepEqual(readFileSync(marker, 'utf8').split('\n').filter(Boolean).sort(), ['included', 'info', 'tracked'], 'control: each driver runs under plain git status');
    rmSync(marker);
    touch();
    assert.deepEqual(gitTree(repo).revision.clean, true, 'unchanged content still reads as clean');
    assert.equal(existsSync(marker), false, 'no filter ran');
    writeFileSync(join(repo, 'a.txt'), 'changed\n');
    assert.deepEqual(gitTree(repo).revision.clean, false, 'a content change still reads as not clean');
    assert.equal(existsSync(marker), false, 'no filter ran');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('the tree reader refuses special and oversized files', { timeout: 10000 }, () => {
  const repo = gitRepo({ 'small.json': '{}', 'big.json': 'x'.repeat(5 * 1024 * 1024 + 1), 'fifo.json': 'placeholder' });
  try {
    execFileSync('git', ['add', '.'], { cwd: repo });
    rmSync(join(repo, 'fifo.json'));
    execFileSync('mkfifo', [join(repo, 'fifo.json')]);
    const tree = gitTree(repo);
    assert.equal(tree.read('small.json'), '{}');
    assert.equal(tree.read('big.json'), null);
    assert.match(tree.readError('big.json'), /larger than 5242880 bytes/);
    // Read in a child process with a hard timeout: opening a FIFO blocks the
    // event loop synchronously, so an in-process test timeout could never fire.
    const probe = `import { gitTree } from ${JSON.stringify(new URL('../../skills/agent-readiness/scripts/lib/tree.mjs', import.meta.url).href)};
      const t = gitTree(${JSON.stringify(repo)}); console.log(JSON.stringify([t.read('fifo.json'), t.readError('fifo.json')]));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', timeout: 20000 });
    assert.deepEqual(JSON.parse(out), [null, 'not a regular file'], 'a FIFO is refused, not read (a blocking read would hang)');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('a symlink inside the audit scope cannot read a file outside it', () => {
  const repo = gitRepo({ 'README.md': '# x' });
  try {
    mkdirSync(join(repo, 'legacy'));
    mkdirSync(join(repo, 'svc'));
    writeFileSync(join(repo, 'legacy', 'package.json'), '{"name":"legacy"}');
    symlinkSync('../legacy/package.json', join(repo, 'svc', 'package.json'));
    execFileSync('git', ['add', '.'], { cwd: repo });
    const tree = gitTree(repo);
    const whole = scopeTree(tree, AUDIT);
    assert.equal(whole.read('svc/package.json'), '{"name":"legacy"}', 'control: with its target in scope, the link is read');
    assert.equal(whole.resolve('svc/package.json'), 'legacy/package.json');
    for (const audit of [{ ...AUDIT, exclusions: ['legacy'] }, { ...AUDIT, roots: ['svc', 'README.md'] }]) {
      const scoped = scopeTree(tree, audit);
      assert.ok(scoped.files.includes('svc/package.json') && !scoped.files.includes('legacy/package.json'), 'fixture: the link is in scope, its target is not');
      assert.equal(scoped.read('svc/package.json'), null, 'the target is not read through the link');
      assert.equal(scoped.readError('svc/package.json'), 'resolves outside the audit scope');
      assert.equal(scoped.resolve('svc/package.json'), null, 'and resolution does not reveal it');
      assert.equal(scoped.read('legacy/package.json'), null, 'nor is it read by its own path');
    }
    // The inventory sees the scoped tree only: the excluded directory's manifest gives svc no stack.
    writeFileSync(join(repo, 'svc', 'Dockerfile'), 'FROM scratch');
    writeFileSync(join(repo, 'svc', 'main.go'), 'package main');
    execFileSync('git', ['add', '.'], { cwd: repo });
    const mech = computeMechanics({ tree: gitTree(repo), audit: { ...AUDIT, exclusions: ['legacy'] } });
    assert.deepEqual(mech.inventory.map((a) => [a.id, a.size]), [['svc', 1]]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('a dangling or escaping symlink keeps the tree reader\'s own reason through the audit scope', () => {
  const repo = gitRepo({ 'a.txt': 'x' });
  try {
    symlinkSync('missing.json', join(repo, 'dangling.json'));
    execFileSync('git', ['add', '.'], { cwd: repo });
    const tree = gitTree(repo);
    assert.equal(tree.read('dangling.json'), null);
    assert.equal(tree.readError('dangling.json'), 'resolves outside the tracked files');
    const scoped = scopeTree(tree, AUDIT);
    assert.equal(scoped.read('dangling.json'), null);
    assert.equal(scoped.readError('dangling.json'), 'resolves outside the tracked files', 'not relabelled as outside the audit scope');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('neither a process filter nor a filter in a submodule runs while the revision is read', () => {
  const later = new Date(Date.now() + 60_000);
  const repo = committedRepo({ '.gitattributes': 'p.txt filter=proc\n', 'p.txt': 'x\n' });
  const sup = committedRepo({ 'r.txt': 'r\n' });
  const sub = committedRepo({ '.gitattributes': 'f.txt filter=subf\n', 'f.txt': 'x\n' });
  const g = (cwd, ...a) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'commit.gpgsign=false', '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd, stdio: 'ignore' });
  try {
    const marker = join(repo, 'FILTER-PWNED');
    execFileSync('git', ['config', 'filter.proc.process', `sh -c 'echo ran >> "${marker}"; cat'`], { cwd: repo });
    utimesSync(join(repo, 'p.txt'), later, later);
    gitTree(repo);
    assert.equal(existsSync(marker), false, 'a process filter must not run');

    g(sup, 'submodule', 'add', '-q', sub, 'mod');
    g(sup, 'commit', '-qm', 'sub');
    const subMarker = join(sup, 'FILTER-PWNED');
    execFileSync('git', ['config', 'filter.subf.clean', `sh -c 'echo sub >> "${subMarker}"; cat'`], { cwd: join(sup, 'mod') });
    utimesSync(join(sup, 'mod', 'f.txt'), later, later);
    gitTree(sup);
    assert.equal(existsSync(subMarker), false, "a submodule's own filter must not run");
    execFileSync('git', ['status', '--porcelain'], { cwd: sup, stdio: 'ignore' });
    assert.equal(existsSync(subMarker), true, 'control: plain git status does run the submodule filter');
  } finally {
    for (const r of [repo, sup, sub]) rmSync(r, { recursive: true, force: true });
  }
});
