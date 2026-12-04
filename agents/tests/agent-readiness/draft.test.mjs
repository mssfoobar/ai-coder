// The `draft` command: it wraps createReport, writing a draft for a frozen audit
// scope to a file that does not exist yet, for the assessor to fill and the
// `report` command to finish.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION, TABLE, createReport, gitTree } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { main } from '../../skills/agent-readiness/scripts/lib/cli.mjs';
import { REPO_FILES, committedRepo, crit, pass, reachable, skip } from './helpers.mjs';

const COMMAND = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-readiness', 'scripts', 'readiness.mjs');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** A committed repository (one application, svc, unless `files` says otherwise) and a scratch directory outside it. */
function setup(t, files = REPO_FILES) {
  const repo = committedRepo(files);
  const dir = mkdtempSync(join(tmpdir(), 'readiness-draft-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); });
  const scope = (value, name = 'scope.json') => { const path = join(dir, name); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); return path; };
  return { repo, dir, scope };
}

/** Run a command in process, collecting what it prints. */
function run(args) {
  const out = [];
  const err = [];
  const code = main(args, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

const SCOPE = { roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [] };

test('draft writes a draft that report accepts once it is filled', (t) => {
  const ctx = setup(t);
  const draftPath = join(ctx.dir, 'draft.json');
  const made = run(['draft', ctx.scope({ ...SCOPE, run: { harness: 'claude-code', model: 'm' } }), '--repo', ctx.repo, '--out', draftPath]);
  assert.equal(made.code, 0, made.err.join('\n'));
  assert.deepEqual(made.err, []);
  const draft = readJson(draftPath);
  // The draft is what createReport gives for the same scope: the command adds nothing.
  assert.deepEqual(draft, JSON.parse(JSON.stringify(createReport({ table: TABLE, tree: gitTree(ctx.repo), audit: SCOPE, named: [], run: { harness: 'claude-code', model: 'm' } }))));
  assert.deepEqual([draft.schemaVersion, draft.tableVersion, draft.scores, draft.finishedAt], [SCHEMA_VERSION, TABLE.tableVersion, null, null]);
  assert.deepEqual(draft.inventory.map((a) => [a.id, a.selection]), [['svc', 'all-sampleable']]);
  const expected = TABLE.criteria.flatMap((c) => (c.scope === 'repo' ? [[c.id, null]] : [[c.id, 'svc']]));
  assert.deepEqual(draft.verdicts.map((v) => [v.criterion, v.app, v.result]), expected.map(([id, app]) => [id, app, null]), 'one unresolved entry per criterion, and per application for an application criterion');
  // Every field the assessor fills is there to see, the summary included.
  for (const v of draft.verdicts) assert.deepEqual(v, { criterion: v.criterion, app: v.app, result: null, summary: null, disjuncts: [], overrides: [], skip: null, checked: [] });
  assert.deepEqual(made.out, ['applications: 1 of 1 selected (svc)', `entries: ${expected.length}`, `draft: ${draftPath}`]);
  assert.ok(readFileSync(draftPath, 'utf8').endsWith('}\n'), 'pretty-printed, with a final newline, for the assessor to edit');
  // Unfilled, it is refused, each unresolved entry named.
  const outDir = join(ctx.dir, 'reports');
  const early = run(['report', draftPath, '--repo', ctx.repo, '--out', outDir]);
  assert.equal(early.code, 1);
  assert.ok(early.err.some((l) => /result must be PASS, FAIL or SKIP/.test(l)), early.err.slice(0, 3).join(' | '));
  // A result alone is not enough: the null summary the draft carries is refused, per entry.
  const noSummary = structuredClone(draft);
  for (const v of noSummary.verdicts) { const c = crit(v.criterion); if (reachable(c, new Set())) pass(v, c, new Set()); else skip(v, c); v.summary = null; }
  for (const o of noSummary.observations) o.evidence = ['looked'];
  const halfPath = join(ctx.dir, 'half.json');
  writeFileSync(halfPath, JSON.stringify(noSummary));
  const half = run(['report', halfPath, '--repo', ctx.repo, '--out', outDir]);
  assert.equal(half.code, 1);
  assert.equal(half.err.filter((l) => /needs a one-line summary of what was found$/.test(l)).length, noSummary.verdicts.length, half.err.slice(0, 2).join(' | '));
  assert.equal(existsSync(outDir), false, 'nothing written');
  // Filled by the assessor: verdicts and evidence only.
  for (const v of draft.verdicts) {
    const c = crit(v.criterion);
    if (reachable(c, new Set())) pass(v, c, new Set());
    else skip(v, c);
  }
  for (const o of draft.observations) o.evidence = ['looked'];
  writeFileSync(draftPath, JSON.stringify(draft));
  const finished = run(['report', draftPath, '--repo', ctx.repo, '--out', outDir]);
  assert.equal(finished.code, 0, finished.err.join('\n'));
  assert.match(finished.out[0], /^readiness: level \d, \d+\.\d% of criteria pass$/);
  const [reportDir] = readdirSync(outDir).filter((n) => n.startsWith('readiness-'));
  const json = readJson(join(outDir, reportDir, 'readiness.json'));
  assert.deepEqual([json.provenance.generator, json.provenance.run], ['readiness.mjs report', { harness: 'claude-code', model: 'm' }], 'the run the scope named is recorded');
  assert.deepEqual(readdirSync(join(outDir, reportDir)).sort(), ['readiness.html', 'readiness.json', 'readiness.md']);
});

test('draft fills in the scope a file leaves out, and passes named applications and added directories through', (t) => {
  const ctx = setup(t, { ...REPO_FILES, 'web/Dockerfile': 'FROM scratch\n', 'web/src/a.ts': 'export {}\n', 'tools/gen.go': 'package main\n' });
  const bare = run(['draft', ctx.scope({}), '--repo', ctx.repo, '--out', join(ctx.dir, 'bare.json')]);
  assert.equal(bare.code, 0, bare.err.join('\n'));
  assert.deepEqual(readJson(join(ctx.dir, 'bare.json')).audit, SCOPE, 'an empty scope is the whole repository, tracked files only');
  assert.equal(bare.out[0], 'applications: 2 of 2 selected (svc, web)');
  const hosted = [{ kind: 'forge', instance: 'https://github.com/example/repo', reachable: true }];
  const named = run(['draft', ctx.scope({ hosted, developerAdded: ['tools'], named: ['web'], exclusions: ['svc'] }, 'named.json'), '--repo', ctx.repo, '--out', join(ctx.dir, 'named.json.out')]);
  assert.equal(named.code, 0, named.err.join('\n'));
  const draft = readJson(join(ctx.dir, 'named.json.out'));
  assert.deepEqual([draft.audit.hosted, draft.audit.developerAdded, draft.audit.exclusions, draft.named], [hosted, ['tools'], ['svc'], ['web']]);
  assert.deepEqual(draft.inventory.map((a) => [a.id, a.selection]), [['web', 'developer-selected'], ['tools', 'not-selected']]);
  assert.equal(named.out[0], 'applications: 1 of 2 selected (web)');
  assert.ok(draft.verdicts.every((v) => v.app === null || v.app === 'web'));
});

test('draft on a repository with no build file drafts one application at the root', (t) => {
  const ctx = setup(t, { 'README.md': '# lib\n', 'package.json': '{"name":"lib"}\n', 'index.js': 'export {}\n' });
  const made = run(['draft', ctx.scope(SCOPE), '--repo', ctx.repo, '--out', join(ctx.dir, 'd.json')]);
  assert.equal(made.code, 0, made.err.join('\n'));
  assert.equal(made.out[0], 'applications: 1 of 1 selected (.)');
  assert.deepEqual(readJson(join(ctx.dir, 'd.json')).inventory.map((a) => [a.id, a.dir, a.stack]), [['.', '.', 'node']]);
});

test('draft refuses to overwrite a file, whatever it holds, and leaves it as it was', (t) => {
  const ctx = setup(t);
  for (const [name, content] of [['an earlier draft', '{"verdicts":["filled in by hand"]}'], ['an empty file', '']]) {
    const target = join(ctx.dir, 'existing.json');
    writeFileSync(target, content);
    const r = run(['draft', ctx.scope(SCOPE), '--repo', ctx.repo, '--out', target]);
    assert.equal(r.code, 1, name);
    assert.deepEqual(r.out, [], `${name}: nothing printed as done`);
    assert.equal(r.err.length, 1);
    assert.match(r.err[0], /existing\.json already exists; draft never overwrites a file, so choose a path that does not exist yet$/);
    assert.equal(readFileSync(target, 'utf8'), content, `${name}: untouched`);
  }
  // A directory at the path is not overwritten either.
  const asDir = run(['draft', ctx.scope(SCOPE), '--repo', ctx.repo, '--out', ctx.dir]);
  assert.equal(asDir.code, 1);
  // The scope is not even read when the output exists: the refusal comes first.
  const target = join(ctx.dir, 'existing.json');
  const missingScope = run(['draft', join(ctx.dir, 'no-such-scope.json'), '--repo', ctx.repo, '--out', target]);
  assert.match(missingScope.err.join('\n'), /already exists/);
});

test('draft: a usage error prints the usage and exits 2, and writes nothing', (t) => {
  const ctx = setup(t);
  const scope = ctx.scope(SCOPE);
  const out = join(ctx.dir, 'never.json');
  for (const args of [
    ['draft'],
    ['draft', scope],
    ['draft', scope, '--repo', ctx.repo],
    ['draft', scope, '--out', out],
    ['draft', '--repo', ctx.repo, '--out', out],
    ['draft', scope, '--repo', ctx.repo, '--out'],
    ['draft', scope, '--repo', ctx.repo, '--out', '--minimum'],
  ]) {
    const r = run(args);
    assert.equal(r.code, 2, JSON.stringify(args));
    assert.match(r.err.join('\n'), /^usage: readiness\.mjs draft <scope\.json> --repo <path> --out <draft\.json> \[--minimum\]\n/);
    assert.deepEqual(r.out, []);
  }
  assert.equal(existsSync(out), false);
  // As a process: the same exit code, the usage on stderr, nothing on stdout.
  const proc = spawnSync(process.execPath, [COMMAND, 'draft', scope], { encoding: 'utf8', cwd: tmpdir() });
  assert.deepEqual([proc.status, proc.stdout], [2, '']);
  assert.match(proc.stderr, /^usage: readiness\.mjs draft /);
});

test('draft: a scope whose roots is not a list exits 1 with one message and no stack trace', (t) => {
  const ctx = setup(t);
  const out = join(ctx.dir, 'never.json');
  for (const [name, scope] of [
    ['roots as a string', { ...SCOPE, roots: '.' }],
    ['roots as a number', { ...SCOPE, roots: 5 }],
    ['roots as an object', { ...SCOPE, roots: { 0: '.' } }],
    ['roots null', { ...SCOPE, roots: null }],
    ['exclusions as a string', { ...SCOPE, exclusions: 'vendor' }],
    ['hosted as an object', { ...SCOPE, hosted: { kind: 'forge' } }],
    ['developerAdded as a string', { ...SCOPE, developerAdded: 'tools' }],
    ['named as a string', { ...SCOPE, named: 'svc' }],
  ]) {
    const path = ctx.scope(scope);
    let r;
    assert.doesNotThrow(() => { r = run(['draft', path, '--repo', ctx.repo, '--out', out]); }, name);
    assert.equal(r.code, 1, name);
    assert.deepEqual(r.out, [], name);
    assert.equal(r.err.length, 1, `${name}: one line (${JSON.stringify(r.err)})`);
    assert.match(r.err[0], /scope\.json is not an audit scope: its roots, exclusions, hosted, developerAdded and named must be lists$/, name);
    assert.equal(/\n|^\s*at |TypeError|is not (?:a function|iterable)/.test(r.err[0]), false, `${name}: no stack trace or engine message`);
    assert.equal(existsSync(out), false, `${name}: nothing written`);
  }
  // As a process: exit 1, the one line on stderr, no stack.
  const proc = spawnSync(process.execPath, [COMMAND, 'draft', ctx.scope({ roots: 'src' }), '--repo', ctx.repo, '--out', out], { encoding: 'utf8', cwd: tmpdir() });
  assert.deepEqual([proc.status, proc.stdout], [1, '']);
  assert.deepEqual(proc.stderr.trim().split('\n').length, 1, proc.stderr);
  assert.doesNotMatch(proc.stderr, /\bat .*\.mjs:\d+/);
});

test('draft: every other failure is one explained line and exit 1, with nothing written', (t) => {
  const ctx = setup(t);
  const out = join(ctx.dir, 'never.json');
  const cases = [
    ['a scope file that is missing', join(ctx.dir, 'missing.json'), ctx.repo, /^cannot read .*missing\.json: /],
    ['a scope that is not JSON', ctx.scope('{ not json', 'broken.json'), ctx.repo, /broken\.json: it is not valid JSON$/],
    ['a scope that is a list', ctx.scope('[]', 'list.json'), ctx.repo, /list\.json does not hold a JSON object \(it holds an array\)$/],
    ['a repository that is not one', ctx.scope(SCOPE), join(ctx.dir, 'no-repo'), /^cannot read .* as a git repository: /],
    ['a named application the inventory lacks', ctx.scope({ ...SCOPE, named: ['ghost'] }, 'ghost.json'), ctx.repo, /^selection: no inventoried application matches: named\[0\]$/],
    ['a sample size', ctx.scope({ ...SCOPE, sampleSize: 3 }, 'sample.json'), ctx.repo, /^selection: sampleSize is no longer a selection input/],
  ];
  for (const [name, scope, repo, message] of cases) {
    let r;
    assert.doesNotThrow(() => { r = run(['draft', scope, '--repo', repo, '--out', out]); }, name);
    assert.equal(r.code, 1, name);
    assert.equal(r.err.length, 1, `${name}: ${JSON.stringify(r.err)}`);
    assert.match(r.err[0], message, name);
    assert.equal(existsSync(out), false, `${name}: nothing written`);
  }
});

test('draft prints no absolute path of the checkout', (t) => {
  const ctx = setup(t);
  const inside = join(ctx.repo, 'draft.json');
  const r = run(['draft', ctx.scope(SCOPE), '--repo', ctx.repo, '--out', inside]);
  assert.equal(r.code, 0, r.err.join('\n'));
  assert.ok(existsSync(inside), 'the draft is written where it was asked for');
  assert.equal(r.out.at(-1), 'draft: draft.json', 'and the path is printed relative to the checkout');
  for (const line of [...r.out, ...r.err]) assert.equal(line.includes(ctx.repo), false, line);
});

test('draft refuses a scope that report would refuse, before any assessment is done', (t) => {
  const { repo, dir, scope } = setup(t);
  const cases = [
    [{ roots: ['/etc'] }, /audit\.roots\[0\] must be a repository-relative path/],
    [{ exclusions: ['../x'] }, /audit\.exclusions\[0\] must be a repository-relative path/],
    [{ developerAdded: ['no-such-dir'] }, /audit\.developerAdded\[0\] names no tracked file or directory/],
    [{ developeradded: ['svc'] }, /has a key that an audit scope does not have/],
    [{ hosted: [{ kind: 'forge', instance: 'https://example.com/o/r', reachable: false }] }, /./],
  ];
  cases.forEach(([value, message], i) => {
    const outPath = join(dir, `refused-${i}.json`);
    const r = run(['draft', scope(value, `scope-${i}.json`), '--repo', repo, '--out', outPath]);
    assert.equal(r.code, 1, JSON.stringify(value));
    assert.match(r.err.join('\n'), message, JSON.stringify(value));
    assert.ok(!existsSync(outPath), 'nothing is written');
  });
});
