// What a finish writes and what reads it back:
// the `render` command, the report record embedded in the HTML, redaction of
// every written file, and the output directory's history index.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMBEDDED_ID, INDEX_FILES, SCHEMA_VERSION, TABLE, createReport, finishReport, gitTree, redactReport, redactSecrets, renderHtml } from '../scripts/readiness.mjs';
import { main } from '../scripts/lib/cli.mjs';
import { INDEX_GENERATOR, indexHtml } from '../scripts/lib/history-index.mjs';
import { AUDIT, FORGE, REPO_FILES, TRACKER, asFinished, committedRepo, complete, crit, embeddedRecord, fail, find, pass, reachable, reportFor, rescore, scenario, skip, withoutRecord } from './helpers.mjs';

const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = nodeFs;
const HERE = dirname(fileURLToPath(import.meta.url));
const COMMAND = join(HERE, '..', 'scripts', 'readiness.mjs');
const at = (iso) => () => new Date(iso);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** A valid report with one FAIL. */
function rich() {
  const ctx = complete();
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  return rescore(ctx);
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A repository, its valid draft and an output directory outside it. */
function setup(t) {
  const repo = committedRepo({ 'README.md': '# demo\n', 'svc/Dockerfile': 'FROM scratch\n', 'svc/go.mod': 'module svc\n', 'svc/main.go': 'package main\n' });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const { report, tree } = reportFor(repo);
  return { repo, tree, draft: report, out: tempDir(t, 'readiness-out-') };
}

const finish = (ctx, draft, iso, extra = {}) => finishReport({ draft, table: TABLE, tree: ctx.tree, outDir: ctx.out, repoRoot: ctx.repo, now: at(iso), ...extra });

/** Runs the command as a process, from a neutral directory, with no repository in sight. */
function runCommand(args) {
  const r = spawnSync(process.execPath, [COMMAND, ...args], { cwd: tmpdir(), encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// ── the render command ──────────────────────────────────────────────────────

scenario('Rendering a finished report without its repository', (t) => {
  const ctx = setup(t);
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  // The JSON moves away from its repository, and the repository is deleted.
  const kept = tempDir(t, 'readiness-kept-');
  const jsonPath = join(kept, 'readiness.json');
  writeFileSync(jsonPath, readFileSync(result.paths.json));
  rmSync(ctx.repo, { recursive: true, force: true });
  const target = join(kept, 'nested', 'rendered');
  const { code, stdout, stderr } = runCommand(['render', jsonPath, '--out', target]);
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.deepEqual(stdout.trim().split('\n'), [`markdown: ${join(target, 'readiness.md')}`, `html: ${join(target, 'readiness.html')}`]);
  assert.deepEqual(readdirSync(target).sort(), ['readiness.html', 'readiness.md']);
  for (const file of ['readiness.md', 'readiness.html']) assert.equal(readFileSync(join(target, file), 'utf8'), readFileSync(join(result.dir, file), 'utf8'), `${file} is byte-identical to what finishReport wrote`);
  assert.deepEqual(readdirSync(join(kept, 'nested')), ['rendered'], 'no temporary directory left beside it');
});

scenario('Rendering into an existing directory', (t) => {
  const ctx = setup(t);
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  const before = Object.fromEntries(readdirSync(result.dir).map((f) => [f, readFileSync(join(result.dir, f), 'utf8')]));
  const empty = tempDir(t, 'readiness-empty-');
  for (const dir of [result.dir, empty]) {
    const errs = [];
    assert.equal(main(['render', result.paths.json, '--out', dir], { out: () => {}, err: (l) => errs.push(l) }), 1, dir);
    assert.match(errs.join('\n'), /already exists; render writes into a new directory only/);
  }
  assert.deepEqual(Object.fromEntries(readdirSync(result.dir).map((f) => [f, readFileSync(join(result.dir, f), 'utf8')])), before, "the report's own directory is untouched");
  assert.deepEqual(readdirSync(empty), [], 'nothing written into an existing empty directory');
  // A draft, a report of another table, or a file that does not parse: exit 1, nothing created.
  const drafts = tempDir(t, 'readiness-drafts-');
  const draftPath = join(drafts, 'draft.json');
  writeFileSync(draftPath, JSON.stringify(ctx.draft));
  const otherTable = join(drafts, 'other.json');
  const json = readJson(result.paths.json);
  writeFileSync(otherTable, JSON.stringify({ ...json, provenance: { ...json.provenance, table: { sha256: '0'.repeat(64) } } }));
  const broken = join(drafts, 'broken.json');
  writeFileSync(broken, '{ not json');
  for (const [path, message] of [[draftPath, /no reportId, so it is not a finished report/], [otherTable, /finished against another criteria table than this one/], [broken, /cannot read .*broken\.json/], [join(drafts, 'missing.json'), /cannot read/]]) {
    const target = join(drafts, `out-${basename(path)}`);
    const errs = [];
    assert.equal(main(['render', path, '--out', target], { out: () => {}, err: (l) => errs.push(l) }), 1, path);
    assert.match(errs.join('\n'), message);
    assert.ok(errs.every((l) => !l.includes('\n')), 'one error per line');
    assert.equal(existsSync(target), false, `${target} must not be created`);
  }
  assert.deepEqual(readdirSync(drafts).sort(), ['broken.json', 'draft.json', 'other.json'], 'no temporary entry left');
  // Usage errors exit 2.
  // `publish` is no longer a command: it is a usage error like any other unknown word.
  for (const args of [['render', result.paths.json], ['render'], ['upload', result.paths.json, '--out', 'x'], ['publish', result.paths.json], []]) {
    const errs = [];
    assert.equal(main(args, { out: () => {}, err: (l) => errs.push(l) }), 2, JSON.stringify(args));
    assert.match(errs.join('\n'), /^usage: readiness\.mjs draft .*\n.*readiness\.mjs report .*\n.*readiness\.mjs render .*\n.*readiness\.mjs criteria /);
    assert.equal(/publish|portal/i.test(errs.join('\n')), false, 'the usage names no publish command');
  }
});

test('a file holding JSON null or another non-object is refused with a reason by both commands', (t) => {
  const ctx = setup(t);
  const dir = tempDir(t, 'readiness-null-');
  for (const text of ['null', '42', '"text"', '[]']) {
    const path = join(dir, 'input.json');
    writeFileSync(path, text);
    for (const args of [['render', path, '--out', join(dir, 'rendered')], ['report', path, '--repo', ctx.repo, '--out', join(dir, 'out')]]) {
      const errs = [];
      assert.equal(main(args, { out: () => {}, err: (l) => errs.push(l) }), 1, `${args[0]} ${text}`);
      assert.ok(errs.length > 0 && errs.every((l) => l.trim().length > 0), `${args[0]} ${text}: every exit 1 explains itself (${JSON.stringify(errs)})`);
    }
  }
  assert.deepEqual(readdirSync(dir), ['input.json'], 'nothing written');
});

test('render redacts and escapes every field of a tampered readiness.json', (t) => {
  const ctx = setup(t);
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const token = `ghp${'_'}${'plantedGHPtoken1234567'}`; // built at run time so no scanner reads a literal token
  const evil = '<img src=x onerror=alert(1)> password=hunter2planted';
  const dir = tempDir(t, 'readiness-tampered-');
  const renderTampered = (name, tamper) => {
    const json = readJson(result.paths.json);
    tamper(json);
    const path = join(dir, `${name}.json`);
    writeFileSync(path, JSON.stringify(json));
    const target = join(dir, `rendered-${name}`);
    const errs = [];
    const code = main(['render', path, '--out', target], { out: () => {}, err: (l) => errs.push(l) });
    for (const l of errs) assert.equal(/hunter2planted|plantedGHPtoken/.test(l), false, `${name}: an error line holds no planted value`);
    return { code, target };
  };
  // Fields the renderer's shape check does not pin: the record renders, redacted and escaped.
  const rendered = renderTampered('rendered', (json) => {
    json.reportId = token;
    json.scores.general.rate.display = evil;
    json.verdicts[0].criterion = `${json.verdicts[0].criterion} password=hunter2planted`;
    json.verdicts[0].summary = evil;
    json.verdicts[1].disjuncts[0].found = evil;
    json.inventory[0].stack = evil;
    json.inventory[0].selection = evil;
    json.inventory[0].id = evil;
    json.repository.remote = evil;
    json.audit.exclusions = [evil];
    json.provenance.skill.name = evil;
    json.observations[0].evidence = [evil];
  });
  assert.equal(rendered.code, 0, 'the tampered record is still a renderable report');
  for (const file of ['readiness.md', 'readiness.html']) {
    const text = readFileSync(join(rendered.target, file), 'utf8');
    assert.equal(text.includes('hunter2planted'), false, `${file}: no password`);
    assert.equal(text.includes('plantedGHPtoken'), false, `${file}: no token`);
    assert.equal(text.includes('<img'), false, `${file}: no markup`);
    assert.match(text, /&lt;img src=x onerror=alert\\?\(1\\?\)&gt;/, `${file}: control, the planted markup is shown as text`);
  }
  // A result that is no result: refused or rendered, and safe either way.
  const odd = renderTampered('odd', (json) => { json.verdicts[0].result = evil; });
  if (odd.code === 0) {
    for (const file of ['readiness.md', 'readiness.html']) {
      const text = readFileSync(join(odd.target, file), 'utf8');
      assert.equal(/hunter2planted|<img/.test(text), false, `${file}: an odd result is redacted and escaped`);
    }
  } else assert.equal(existsSync(odd.target), false, 'refused, and nothing written');
});

test('a failed write of a rendering exits 1 and leaves nothing behind', (t) => {
  const ctx = setup(t);
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  for (const [name, broken] of [
    ['rename', { renameSync: () => { throw new Error('disk full'); } }],
    ['second file', (() => { let n = 0; return { writeFileSync: (...args) => { n += 1; if (n === 2) throw new Error('disk full'); return nodeFs.writeFileSync(...args); } }; })()],
  ]) {
    const parent = tempDir(t, 'readiness-render-fail-');
    const target = join(parent, 'rendered');
    const out = [];
    const errs = [];
    const code = main(['render', result.paths.json, '--out', target], { out: (l) => out.push(l), err: (l) => errs.push(l), fs: { ...nodeFs, ...broken } });
    assert.equal(code, 1, name);
    assert.deepEqual(errs, ['writing the rendering failed: disk full'], name);
    assert.deepEqual(out, [], `${name}: no path printed`);
    assert.equal(existsSync(target), false, `${name}: no output directory`);
    assert.deepEqual(readdirSync(parent), [], `${name}: no temporary entry left`);
  }
});

// ── the embedded record ─────────────────────────────────────────────────────

scenario('Embedded report record', (t) => {
  const ctx = setup(t);
  const draft = structuredClone(ctx.draft);
  find(draft, 'pr_templates').summary = 'ends </script><script>alert(1)</script> and <!-- & "quotes"';
  find(draft, 'pr_templates').disjuncts[0].found = '</SCRIPT > line para bidi‮';
  const result = finish(ctx, draft, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const html = readFileSync(result.paths.html, 'utf8');
  const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.deepEqual(blocks.map((m) => m[1].trim()), [`type="application/json" id="${EMBEDDED_ID}"`], 'exactly one script element: the record, which nothing executes');
  const [, , text] = blocks[0];
  for (const raw of ['<', '>', '&', ' ', ' ', '‮']) assert.equal(text.includes(raw), false, `raw ${JSON.stringify(raw)} in the record`);
  const json = readJson(result.paths.json);
  assert.deepEqual(JSON.parse(text), json, 'the record round-trips to readiness.json');
  assert.deepEqual(embeddedRecord(html), json);
  assert.ok(html.trimEnd().endsWith(`${text}</script>\n</body>\n</html>`), 'the record is the last thing in the body, after everything a reader sees');
  // The payload cannot close the element or open another: outside the record there is no script element at all.
  const markup = withoutRecord(html);
  assert.equal(/<script\b|<\/script>/i.test(markup), false, 'the payload never becomes a script element');
  assert.ok(markup.includes('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; and &lt;!-- &amp; &quot;quotes&quot;'), 'control: it is shown as text');
});

test('the embedded record is redacted even when the report given to the renderer is not', () => {
  const ctx = rich();
  const token = `ghp${'_'}${'Ab1'.repeat(12)}`; // built at run time so no scanner reads a literal token
  find(ctx.report, 'pr_templates').summary = `leaks ${token} and password=hunter2correct`;
  const html = renderHtml(asFinished(ctx.report, ctx.table), { table: ctx.table });
  assert.ok(!html.includes('hunter2correct') && !html.includes(token.slice(0, 10)));
  assert.equal(embeddedRecord(html).verdicts.find((v) => v.criterion === 'pr_templates').summary, redactSecrets(`leaks ${token} and password=hunter2correct`));
});

// ── redaction of every written file ─────────────────────────────────────────

/** Every secret shape redactSecrets knows, each as one line (with what must not survive). */
function secretShapes() {
  const ghp = `ghp${'_'}${'16C7e42F292c6912E7710c838347Ae178B4a'}`; // built at run time so no scanner reads a literal token
  return [
    ['PEM block', '-----BEGIN RSA PRIVATE KEY-----\nMIIEpQIBAAKCplantedPEM\n-----END RSA PRIVATE KEY-----', 'MIIEpQIBAAKCplantedPEM'],
    ['truncated PEM', '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEplantedTRUNC', 'MHcCAQEEplantedTRUNC'],
    // nosemgrep: generic.secrets.security.detected-jwt-token.detected-jwt-token -- invented token, as in safety.test.mjs
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'], // nosemgrep: generic.secrets.security.detected-jwt-token.detected-jwt-token
    ['GitHub token', ghp, ghp.slice(4)],
    ['Anthropic key', `sk-${'ant'}-api03-plantedANTHROPICkey`, 'plantedANTHROPICkey'],
    ['OpenAI project key', `sk-${'proj'}-plantedOPENAIkey000`, 'plantedOPENAIkey000'],
    ['password assignment', 'password=hunter2planted', 'hunter2planted'],
    ['api key assignment', 'api_key: zzzz-planted-key-0000', 'zzzz-planted-key-0000'],
    ['AWS secret', 'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIplanted', 'wJalrXUtnFEMIplanted'],
    ['AWS key id', 'AKIAPLANTEDEXAMPLE00', 'AKIAPLANTEDEXAMPLE00'],
    ['bearer token', 'Authorization: Bearer plantedbearer0123456789', 'plantedbearer0123456789'],
    ['credentialed URI', 'postgres://svc:plantedDBpw@db:5432/app', 'plantedDBpw'],
  ];
}

scenario('No secrets in any written file', (t) => {
  const repo = committedRepo({ 'README.md': '# demo\n', 'svc/Dockerfile': 'FROM scratch\n', 'svc/go.mod': 'module svc\n', 'svc/main.go': 'package main\n' });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const out = tempDir(t, 'readiness-out-');
  const shapes = secretShapes();
  const all = shapes.map(([, s]) => s).join(' ; ');
  const tree = gitTree(repo);
  const audit = { ...AUDIT, hosted: [{ ...FORGE[0], instance: `https://bob:${'hunter2planted'}@github.com/o/r` }, TRACKER[0]], verification: { scope: all, commands: [all] } };
  const draft = createReport({ table: TABLE, tree, audit, run: { harness: all, model: all } });
  const declared = new Set(['forge', 'tracker']);
  for (const v of draft.verdicts) {
    fail(v, crit(v.criterion), declared);
    v.summary = all;
    for (const d of v.disjuncts) d.found = all;
    // A checked disjunct's finding is free text too (validation reads only its id for a FAIL).
    v.checked = v.disjuncts.map((d) => ({ id: d.id, holds: d.holds, found: all }));
  }
  for (const o of draft.observations) o.evidence = [all, all];
  // A proposal's effort, kind and riskTrigger are enumerations validation checks, so only its text fields can carry a secret.
  draft.proposals = [{ criterion: 'pr_templates', kind: 'document', summary: all, acceptance: all, effort: 'small', requiresReview: false, riskTrigger: 'none' }];
  // An earlier report in the directory whose copied fields hold secrets (as a hand-edited or older file could).
  const first = finishReport({ draft: { ...draft, run: {} }, table: TABLE, tree, outDir: out, repoRoot: repo, now: at('2026-10-11T08:00:00.000Z') });
  assert.equal(first.ok, true, JSON.stringify(first.errors));
  const earlier = readJson(first.paths.json);
  writeFileSync(first.paths.json, JSON.stringify({ ...earlier, tableVersion: all, finishedAt: '2026-10-11T08:00:00.000Z', scores: { ...earlier.scores, general: { ...earlier.scores.general, rate: { ...earlier.scores.general.rate, display: all } } } }));
  const result = finishReport({ draft, table: TABLE, tree, outDir: out, repoRoot: repo, now: at('2026-10-12T08:00:00.000Z') });
  assert.equal(result.ok, true, `the report still validates: ${JSON.stringify(result.errors)}`);
  const written = [result.paths.json, result.paths.md, result.paths.html, result.index.json, result.index.html];
  for (const path of written) {
    const text = readFileSync(path, 'utf8');
    for (const [name, , secret] of shapes) assert.equal(text.includes(secret), false, `${name} in ${basename(path)}`);
  }
  const json = readJson(result.paths.json);
  assert.ok(json.verdicts.every((v) => v.summary.includes('[REDACTED')), 'control: the planted text was written, redacted');
  assert.ok(json.verdicts.every((v) => v.checked.length && v.checked.every((d) => d.found.includes('[REDACTED'))), 'control: every checked finding was written, redacted');
  assert.equal(json.audit.hosted[0].instance, 'https://bob:[REDACTED]@github.com/o/r');
  // Identifiers, enumerations and recomputed values are left alone.
  assert.deepEqual(json.verdicts.map((v) => [v.criterion, v.app, v.result, v.disjuncts.map((d) => d.id)]), draft.verdicts.map((v) => [v.criterion, v.app, 'FAIL', v.disjuncts.map((d) => d.id)]));
  assert.deepEqual([json.audit.roots, json.inventory, json.revision], [draft.audit.roots, draft.inventory, draft.revision]);
});

test('secret-shaped identifiers validation recomputes are kept in readiness.json, so the report still finishes', (t) => {
  // Built at run time so no scanner reads a literal token.
  const app = `sk${'_'}payment_service`;
  const added = `ghp${'_'}devtoolsdirectory1`;
  const excluded = `sk${'_'}vendored_thirdparty`;
  const repo = committedRepo({
    'README.md': '# demo\n',
    [`${app}/Dockerfile`]: 'FROM scratch\n', [`${app}/go.mod`]: 'module x\n', [`${app}/main.go`]: 'package main\n',
    'svc/Dockerfile': 'FROM scratch\n', 'svc/main.go': 'package main\n',
    [`${added}/main.go`]: 'package main\n',
    [`${excluded}/Dockerfile`]: 'FROM scratch\n', [`${excluded}/main.go`]: 'package main\n',
  });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const out = tempDir(t, 'readiness-out-');
  const tree = gitTree(repo);
  // No root is '.', so each root decides what is in scope; the exclusion and the developer-added directory decide the inventory.
  const audit = { ...AUDIT, roots: ['README.md', app, 'svc', added, excluded], exclusions: [excluded], developerAdded: [added] };
  const draft = createReport({ table: TABLE, tree, audit, named: [app, added] });
  assert.deepEqual(draft.inventory.map((a) => a.id).sort(), [added, app, 'svc'].sort(), 'fixture: the exclusion drops an application');
  for (const v of draft.verdicts) {
    const c = crit(v.criterion);
    if (v.app === app && c.skip?.kind === 'does-not-apply') skip(v, c); // the skip lists name the application
    else if (reachable(c, new Set())) pass(v, c, new Set());
    else skip(v, c);
  }
  for (const o of draft.observations) o.evidence = ['looked'];
  const result = finishReport({ draft, table: TABLE, tree, outDir: out, repoRoot: repo, now: at('2026-10-12T08:00:00.000Z') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const json = readJson(result.paths.json);
  assert.deepEqual(json.named, [app, added]);
  assert.deepEqual([json.audit.roots, json.audit.exclusions, json.audit.developerAdded], [audit.roots, audit.exclusions, audit.developerAdded]);
  assert.ok(json.scores.general.skips.some((s) => s.app === app), 'the skips name the application as written');
  const secrets = [app, added, excluded].map((s) => s.slice(s.indexOf('_') + 1));
  for (const path of [result.paths.md, result.paths.html, result.index.json, result.index.html]) {
    const text = readFileSync(path, 'utf8');
    for (const secret of secrets) assert.equal(text.includes(secret), false, `${secret} in ${basename(path)}`);
  }
});

test('a secret-shaped reason the helper recorded is redacted, and the report still finishes', (t) => {
  // Built at run time so no scanner reads a literal token.
  const app = `sk${'_'}payment_service`;
  const repo = committedRepo({ 'README.md': '# demo\n', [`${app}/Dockerfile`]: 'FROM scratch\n', [`${app}/main.go`]: 'package main\n' });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const { report: draft, tree } = reportFor(repo);
  assert.notEqual(redactSecrets(app), app, 'fixture: the directory has a secret shape');
  // The checkout's history reason is free text the helper records (a git error can quote a path).
  const reason = `git error: cannot read ${app}/x password=hunter2PLANTED`;
  const shallowTree = { ...tree, history: { full: false, reason } };
  const result = finishReport({ draft: { ...draft, history: shallowTree.history }, table: TABLE, tree: shallowTree, outDir: tempDir(t, 'readiness-out-'), repoRoot: repo, now: at('2026-10-12T08:00:00.000Z') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(readJson(result.paths.json).history, { full: false, reason: redactSecrets(reason) });
  assert.notEqual(redactSecrets(reason), reason, 'fixture: the reason has a secret shape');
  const secret = app.slice(app.indexOf('_') + 1);
  for (const path of [result.paths.md, result.paths.html, result.index.json, result.index.html]) {
    const text = readFileSync(path, 'utf8');
    assert.equal(text.includes(secret) || text.includes('hunter2PLANTED'), false, basename(path));
  }
});

test('a secret in a field validation does not check is redacted in readiness.json too', (t) => {
  const ctx = setup(t);
  const secret = 'hunter2PLANTED';
  const S = `password=${secret}`;
  const d = structuredClone(ctx.draft);
  // Keys no validation reads, at every level a draft can carry them. (An audit
  // path naming no tracked file is refused, so it cannot carry free text.)
  d.notes = S;
  d.audit.notes = S;
  d.inventory[0].note = S;
  d.revision.note = S;
  d.observations[0].note = S;
  d.observations[0].extra = { deeper: [S] };
  d.verdicts[0].note = S;
  d.verdicts[0].disjuncts[0].note = S;
  const result = finish(ctx, d, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  for (const path of [...Object.values(result.paths), ...Object.values(result.index)]) {
    assert.equal(readFileSync(path, 'utf8').includes(secret), false, basename(path));
  }
  const json = readJson(result.paths.json);
  assert.equal(json.notes, 'password=[REDACTED]', 'control: the unknown key was written, redacted');
  assert.equal(json.observations[0].extra.deeper[0], 'password=[REDACTED]');
  assert.deepEqual(json.inventory.map((a) => [a.id, a.dir]), ctx.draft.inventory.map((a) => [a.id, a.dir]), 'identifiers unchanged');
});

test('a credential written as a key and value, or a secret-shaped key, is redacted in every written file', (t) => {
  const ctx = setup(t);
  const secret = 'hunter2planted';
  const token = `ghp${'_'}${'plantedGHPtoken1234567'}`; // built at run time so no scanner reads a literal token
  const d = structuredClone(ctx.draft);
  d.audit.verification = { scope: 's', commands: ['c'], env: { password: secret, nested: { api_key: secret }, tokens: [secret] } };
  d.verdicts[0].context = { password: secret };
  d.notes = { AWS_SECRET_ACCESS_KEY: secret, [token]: 'x' };
  d.verdicts[0][token] = 'x';
  d.verdicts[0].disjuncts[0][token] = 'x';
  d.observations[0][token] = 'x';
  d.inventory[0][token] = 'x';
  d.audit[token] = 'x';
  d.revision[token] = 'x';
  const result = finish(ctx, d, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  for (const path of [...Object.values(result.paths), ...Object.values(result.index)]) {
    const text = readFileSync(path, 'utf8');
    assert.equal(text.includes(secret), false, `${basename(path)}: no value`);
    assert.equal(text.includes('plantedGHPtoken'), false, `${basename(path)}: no secret-shaped key`);
  }
  const json = readJson(result.paths.json);
  assert.equal(json.audit.verification.env.password, '[REDACTED]', 'control: the key is kept, its value redacted');
  assert.equal(json.notes.AWS_SECRET_ACCESS_KEY, '[REDACTED]');
  assert.equal(json.audit.verification.scope, 's', 'other values are left alone');
  assert.deepEqual(Object.keys(json.scores.general.criteria).filter((k) => /secret/.test(k)).sort(), ['secrets_kept_out'], 'a criterion id that names secrets is not a credential');
});

test("an application's directory must be the one the inventory rule finds", (t) => {
  const ctx = setup(t);
  const d = structuredClone(ctx.draft);
  d.inventory[0].dir = 'password=hunter2PLANTED';
  const result = finish(ctx, d, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /inventory svc\.dir differs from the recomputed "svc"/);
  assert.deepEqual(readdirSync(ctx.out), [], 'nothing written');
});

test('report redaction is deny by default: every string not an identifier is redacted', () => {
  const S = 'password=hunter2deny';
  const R = 'password=[REDACTED]';
  const r = { schemaVersion: '4.0', unknown: S, audit: { hosted: [{ kind: 'forge', instance: 'x', note: S }], other: { list: [S] } }, provenance: { run: { harness: S }, extra: S }, scores: { general: { note: S } }, repository: { id: null, basis: 'unknown', remote: null } };
  const red = redactReport(r);
  assert.deepEqual(red, { schemaVersion: '4.0', unknown: R, audit: { hosted: [{ kind: 'forge', instance: 'x', note: R }], other: { list: [R] } }, provenance: { run: { harness: R }, extra: R }, scores: { general: { note: R } }, repository: { id: null, basis: 'unknown', remote: null } });
});

test('report redaction is idempotent and leaves identifiers alone', () => {
  const ctx = rich();
  const r = asFinished(ctx.report, ctx.table);
  find(r, 'pr_templates').summary = 'password=hunter2correct';
  const once = redactReport(r);
  assert.deepEqual(redactReport(once), once);
  assert.equal(find(once, 'pr_templates').summary, 'password=[REDACTED]');
  const secretApp = `token=${'abc123'.repeat(3)}`;
  const withApp = { ...r, inventory: [{ id: secretApp }], verdicts: [{ criterion: 'pr_templates', app: secretApp, disjuncts: [{ id: 'pr_templates.d1', found: 'password=x1y2z3w4' }] }] };
  const red = redactReport(withApp);
  assert.equal(red.verdicts[0].app, secretApp, 'an application id is an identifier');
  assert.deepEqual(red.inventory, withApp.inventory);
  assert.equal(red.verdicts[0].disjuncts[0].found, 'password=[REDACTED]');
  assert.equal(redactReport(null), null);
});

// ── the history index ───────────────────────────────────────────────────────

const INDEX_KEYS = ['reportId', 'dir', 'finishedAt', 'revision', 'repository', 'tableVersion', 'schemaVersion', 'level', 'rate', 'comparable'];

scenario('History index', (t) => {
  const ctx = setup(t);
  const a = finish(ctx, ctx.draft, '2026-10-10T08:00:00.000Z');
  const b = finish(ctx, ctx.draft, '2026-10-11T08:00:00.000Z');
  mkdirSync(join(ctx.out, 'readiness-broken'));
  writeFileSync(join(ctx.out, 'readiness-broken', 'readiness.json'), '{ not json');
  const c = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  for (const r of [a, b, c]) assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(c.index, { json: join(ctx.out, INDEX_FILES.json), html: join(ctx.out, INDEX_FILES.html) });
  const index = readJson(c.index.json);
  assert.equal(index.length, 3, 'the three readable reports; the unreadable one is left out');
  for (const e of index) assert.deepEqual(Object.keys(e), INDEX_KEYS);
  const reports = [a, b, c].map((r) => readJson(r.paths.json));
  assert.deepEqual(index, reports.map((r, i) => ({
    reportId: r.reportId,
    dir: basename([a, b, c][i].dir),
    finishedAt: r.finishedAt,
    revision: r.revision.commit,
    repository: r.repository,
    tableVersion: TABLE.tableVersion,
    schemaVersion: SCHEMA_VERSION,
    level: r.scores.general.level,
    rate: r.scores.general.rate.display,
    comparable: true,
  })), 'oldest first, every field from its report');
  const html = readFileSync(c.index.html, 'utf8');
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, index.map((e) => `./${e.dir}/readiness.html`));
  for (const e of index) assert.ok(html.includes(e.reportId));
  assert.equal(/<script|<link|<img|<iframe|\ssrc=|url\(|@import/i.test(html), false, 'the index loads nothing and runs nothing');
  assert.ok(html.includes('--bg:#FFFFFF') && html.includes('prefers-color-scheme:dark'), 'colour tokens, light and dark');
  assert.deepEqual(readdirSync(ctx.out).filter((n) => n.startsWith('.')), [], 'no temporary entry left');
  // An earlier report finishes history only; the index is derived, so deleting it loses nothing.
  rmSync(c.index.json);
  rmSync(c.index.html);
  const d = finish(ctx, ctx.draft, '2026-10-13T08:00:00.000Z');
  assert.equal(readJson(d.index.json).length, 4, 'rebuilt from the reports');
});

test('an index.html rename that fails after index.json was renamed says which file was rewritten', (t) => {
  const ctx = setup(t);
  assert.equal(finish(ctx, ctx.draft, '2026-10-11T08:00:00.000Z').ok, true);
  const failing = { ...nodeFs, renameSync: (from, to) => { if (/index\.html$/.test(to)) throw new Error('disk full'); return nodeFs.renameSync(from, to); } };
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z', { fs: failing });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(readJson(result.index.json).length, 2, 'index.json was rewritten');
  assert.equal((readFileSync(result.index.html, 'utf8').match(/readiness\.html"/g) ?? []).length, 1, 'index.html still lists one');
  assert.deepEqual(result.warnings, ['index.json was rewritten but index.html was not: disk full; the two disagree until the next finish rewrites both; the report itself was written']);
  assert.deepEqual(readdirSync(ctx.out).filter((n) => n.startsWith('.')), [], 'no temporary entry left');
});

test('a failure reading the output directory after the report was written is a warning, not a failure', (t) => {
  const ctx = setup(t);
  // readdirSync of the output directory throws once a report directory is in it, i.e. only after the report was written.
  const failingAfterWrite = (out) => ({ ...nodeFs, readdirSync: (path, ...rest) => { if (path === out && nodeFs.readdirSync(out).some((n) => n.startsWith('readiness-2'))) throw new Error('EIO'); return nodeFs.readdirSync(path, ...rest); } });
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z', { fs: failingAfterWrite(ctx.out) });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.warnings, ['the history index was not rewritten: EIO; the report itself was written']);
  for (const path of Object.values(result.paths)) assert.ok(existsSync(path), `${path} kept`);
  const draftPath = join(tempDir(t, 'readiness-draft-'), 'draft.json');
  writeFileSync(draftPath, JSON.stringify(ctx.draft));
  const out = tempDir(t, 'readiness-out-');
  const err = [];
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', out], { out: () => {}, err: (l) => err.push(l), fs: failingAfterWrite(out) });
  assert.equal(code, 0, err.join('\n'));
  assert.deepEqual(err, ['warning: the history index was not rewritten: EIO; the report itself was written']);
});

scenario('Existing index kept', (t) => {
  // The assessed repository's root as the output directory, with its own tracked index files.
  const mine = { 'index.html': 'MY SITE\n', 'index.json': '{"mine":1}\n' };
  const repo = committedRepo({ ...REPO_FILES, ...mine });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const { report, tree } = reportFor(repo);
  const tracked = finishReport({ draft: report, table: TABLE, tree, outDir: repo, repoRoot: repo, now: at('2026-10-12T08:00:00.000Z') });
  assert.equal(tracked.ok, true, JSON.stringify(tracked.errors));
  for (const [file, text] of Object.entries(mine)) assert.equal(readFileSync(join(repo, file), 'utf8'), text, `${file} untouched`);
  assert.equal(tracked.warnings.length, 1, JSON.stringify(tracked.warnings));
  assert.match(tracked.warnings[0], /index\.json and index\.html are tracked files of the assessed repository; the history index was not rewritten; the report itself was written/);
  // Outside any repository: an index.html or index.json this tool did not write is kept, and so is the other file's absence.
  for (const [file, text] of [['index.html', '<!doctype html><title>docs</title>\n'], ['index.json', '{"mine":1}\n'], ['index.json', '[]\n'], ['index.json', '[{"page":"a"}]\n']]) {
    const ctx = setup(t);
    writeFileSync(join(ctx.out, file), text);
    const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.equal(readFileSync(join(ctx.out, file), 'utf8'), text, `${file} ${text.trim()} untouched`);
    assert.deepEqual(readdirSync(ctx.out).filter((n) => n.startsWith('index.')), [file], 'its partner is not written either');
    assert.deepEqual(result.warnings, [`${file} in the output directory was not written by this tool; the history index was not rewritten; the report itself was written`]);
    assert.ok(existsSync(result.paths.json));
  }
});

test('an index.html written under the skill\'s earlier name is still this tool\'s, and is rewritten with the new marker', (t) => {
  const ctx = setup(t);
  const old = '<!doctype html><meta name="generator" content="ai-coder-readiness history index"><title>old</title>\n';
  writeFileSync(join(ctx.out, 'index.html'), old);
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z');
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.warnings, []);
  const html = readFileSync(join(ctx.out, 'index.html'), 'utf8');
  assert.ok(html.includes(INDEX_GENERATOR) && INDEX_GENERATOR.includes('agent-readiness'), 'rewritten under the new name');
  assert.equal(html.includes('<title>old</title>'), false);
});

test('index links cannot become a scheme, and its text is escaped', () => {
  const html = indexHtml([{ reportId: '<b>x</b>', dir: 'javascript:alert(1)', finishedAt: '"><script>', revision: 'r', repository: { id: null, basis: 'unknown', remote: null }, tableVersion: '1.0', schemaVersion: '4.0', level: null, rate: null, comparable: false }]);
  assert.ok(html.includes('href="./javascript%3Aalert(1)/readiness.html"'), html);
  assert.equal(/<b>|<script/.test(html), false);
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && html.includes('&quot;&gt;&lt;script&gt;'));
});

scenario('Index failure keeps the report', (t) => {
  const ctx = setup(t);
  const failing = { ...nodeFs, renameSync: (from, to) => { if (/index\.(json|html)$/.test(to)) throw new Error('disk full'); return nodeFs.renameSync(from, to); } };
  const result = finish(ctx, ctx.draft, '2026-10-12T08:00:00.000Z', { fs: failing });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /history index \(index\.json, index\.html\) was not rewritten: disk full; the report itself was written/);
  for (const path of Object.values(result.paths)) assert.ok(existsSync(path), `${path} kept`);
  assert.deepEqual(readdirSync(ctx.out).filter((n) => !n.startsWith('readiness-2')), [], 'no index and no temporary entry');
  // Through the command: the warning is printed and the exit code is 0.
  const draftPath = join(tempDir(t, 'readiness-draft-'), 'draft.json');
  writeFileSync(draftPath, JSON.stringify(ctx.draft));
  const out = [];
  const err = [];
  const code = main(['report', draftPath, '--repo', ctx.repo, '--out', ctx.out], { out: (l) => out.push(l), err: (l) => err.push(l), fs: failing });
  assert.equal(code, 0, err.join('\n'));
  assert.deepEqual(err.map((l) => l.slice(0, 9)), ['warning: ']);
  assert.ok(out.some((l) => l.startsWith('html: ')));
});
