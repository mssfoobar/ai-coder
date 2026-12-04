// The minimum run (D580–D584): `draft --minimum` writes entries for the six
// items of the table's `minimum` list only, and the `minimum` command checks the
// filled draft, reads the repository's tracked exceptions file, prints the
// "on AI Coder" result and writes the small record the team commits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLE } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { main } from '../../skills/agent-readiness/scripts/lib/cli.mjs';
import { EXCEPTIONS_PATH, RECORD_PATH, minimumTable } from '../../skills/agent-readiness/scripts/lib/minimum.mjs';
import { skillInfo } from '../../skills/agent-readiness/scripts/lib/provenance.mjs';
import { commit, committedRepo, crit, fail, pass, skip } from './helpers.mjs';

const SIX = ['agents_md', 'tests_runnable', 'ownership_documented', 'secrets_kept_out', 'agent_sandboxing', 'risk_scaled_approval'];
const TWO_APPS = {
  'README.md': '# demo\n',
  'svc/Dockerfile': 'FROM scratch\n',
  'svc/go.mod': 'module svc\n',
  'svc/main.go': 'package main\n',
  'web/Dockerfile': 'FROM scratch\n',
  'web/package.json': '{"name":"web"}\n',
  'web/src/a.ts': 'export {}\n',
};
const SCOPE = { roots: ['.'], exclusions: [], hosted: [], verification: null, developerAdded: [] };
const NOW = () => new Date('2026-12-03T05:00:00Z');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function run(args) {
  const out = [];
  const err = [];
  const code = main(args, { out: (l) => out.push(l), err: (l) => err.push(l), now: NOW });
  return { code, out, err, text: out.join('\n') };
}

/** A committed repository (changed by `prepare` before the draft), a scratch directory outside it, and a minimum draft for it. */
function setup(t, { files = TWO_APPS, prepare = () => {} } = {}) {
  const repo = committedRepo(files);
  prepare(repo);
  const dir = mkdtempSync(join(tmpdir(), 'readiness-minimum-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); });
  const scopePath = join(dir, 'scope.json');
  writeFileSync(scopePath, JSON.stringify(SCOPE));
  const draftPath = join(dir, 'draft.json');
  const made = run(['draft', scopePath, '--repo', repo, '--out', draftPath, '--minimum']);
  assert.equal(made.code, 0, made.err.join('\n'));
  return { repo, dir, draftPath, draft: readJson(draftPath), made };
}

/** Fill every entry: PASS unless `results` says otherwise ({ criterion or criterion::app: 'FAIL' | 'SKIP' }). */
function fill(draft, results = {}) {
  const filled = structuredClone(draft);
  for (const v of filled.verdicts) {
    const c = crit(v.criterion);
    const want = results[`${v.criterion}::${v.app ?? ''}`] ?? results[v.criterion] ?? 'PASS';
    if (want === 'PASS') pass(v, c, new Set());
    else if (want === 'FAIL') fail(v, c);
    else skip(v, c);
    v.summary = `${v.criterion}${v.app ? ` in ${v.app}` : ''}: ${want.toLowerCase()} summary`;
  }
  return filled;
}

function write(ctx, draft) {
  const path = join(ctx.dir, `filled-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(path, JSON.stringify(draft));
  return path;
}

const record = (ctx) => readJson(join(ctx.repo, RECORD_PATH));

test('draft --minimum writes entries for the six items only, per application for tests_runnable', (t) => {
  const ctx = setup(t);
  assert.deepEqual(ctx.draft.verdicts.map((v) => [v.criterion, v.app]), [
    ['agents_md', null], ['tests_runnable', 'svc'], ['tests_runnable', 'web'], ['ownership_documented', null],
    ['secrets_kept_out', null], ['agent_sandboxing', null], ['risk_scaled_approval', null],
  ].sort((a, b) => TABLE.criteria.findIndex((c) => c.id === a[0]) - TABLE.criteria.findIndex((c) => c.id === b[0])));
  assert.equal(ctx.draft.minimum, true, 'the draft says it is a minimum draft');
  assert.deepEqual(ctx.draft.observations, [], 'a minimum run reports no observation');
  assert.ok(ctx.made.out.includes('entries: 7'), ctx.made.out.join(' | '));
});

test('minimumTable keeps the six criteria, the version and nothing a full run needs', () => {
  const m = minimumTable(TABLE);
  assert.deepEqual(m.criteria.map((c) => c.id).sort(), [...SIX].sort());
  assert.equal(m.tableVersion, TABLE.tableVersion);
  assert.deepEqual(m.observations, []);
  assert.equal(m.startHere, undefined);
  assert.throws(() => minimumTable({ ...TABLE, minimum: undefined }), /has no minimum list/);
});

test('all six met: "on AI Coder: pass", each item with its evidence, and a committed record', (t) => {
  const ctx = setup(t);
  const result = run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: pass');
  for (const id of SIX) {
    const line = result.out.find((l) => l.startsWith(`- ${crit(id).title} (${id}): `));
    assert.ok(line, `a line for ${id}`);
    assert.match(line, /: met\b/);
  }
  assert.match(result.text, /agents_md: pass summary/, 'the evidence is printed');
  assert.match(result.text, /met in 2 of 2 applications/);
  assert.match(result.text, /The minimum does not check that CI runs on every change or that every change is reviewed\./);
  assert.ok(result.out.includes(`record: ${RECORD_PATH}`));
  const r = record(ctx);
  const commitId = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.repo, encoding: 'utf8' }).trim();
  assert.deepEqual(r, {
    record: 'ai-coder-minimum',
    date: '2026-12-03',
    revision: { commit: commitId, clean: true },
    tableVersion: TABLE.tableVersion,
    skill: skillInfo(),
    result: 'pass',
    items: SIX.map((id) => ({ id, verdict: 'met', result: 'PASS', ...(id === 'tests_runnable' ? { applications: { met: 2, assessed: 2 } } : {}) })),
    exceptions: [],
  });
});

test('tests_runnable is met when one application has tests, and the result says how many do', (t) => {
  const ctx = setup(t);
  const result = run(['minimum', write(ctx, fill(ctx.draft, { 'tests_runnable::web': 'FAIL' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: pass');
  assert.match(result.text, /\(tests_runnable\): met in 1 of 2 applications/);
  assert.deepEqual(record(ctx).items.find((i) => i.id === 'tests_runnable'), { id: 'tests_runnable', verdict: 'met', result: 'PASS', applications: { met: 1, assessed: 2 } });
});

test('an item not met: "not yet", the item named with what is missing, and still a record', (t) => {
  const ctx = setup(t);
  const filled = fill(ctx.draft, { ownership_documented: 'FAIL', agent_sandboxing: 'SKIP', tests_runnable: 'FAIL' });
  const result = run(['minimum', write(ctx, filled), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: not yet (3 of 6 items met)');
  assert.match(result.text, /\(ownership_documented\): not met\. ownership_documented: fail summary/);
  assert.match(result.text, /\(agent_sandboxing\): not met \(skipped: forge not declared\)\./);
  assert.match(result.text, /\(tests_runnable\): not met in any of 2 applications/);
  const r = record(ctx);
  assert.equal(r.result, 'not-yet');
  assert.deepEqual(r.items.filter((i) => i.verdict !== 'met').map((i) => [i.id, i.verdict, i.result]), [['tests_runnable', 'not-met', 'FAIL'], ['ownership_documented', 'not-met', 'FAIL'], ['agent_sandboxing', 'not-met', 'SKIP']]);
});

const EXCEPTION = { item: 'agent_sandboxing', kind: 'met-elsewhere', where: 'a ruleset on the forge blocks direct pushes to main', reason: 'The forge rule protects main; the committed hooks are opt-in.', by: 'Jane Tan, team lead', date: '2026-12-01' };

/** Commit an exceptions file into the repository. */
const except = (value) => (repo) => commit(repo, { [EXCEPTIONS_PATH]: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }, 'exceptions');

test('an exception is printed in full and never turned into a pass', (t) => {
  const ctx = setup(t, { prepare: except({ exceptions: [EXCEPTION] }) });
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: pass, with 1 exception');
  const line = result.out.find((l) => l.includes('(agent_sandboxing)'));
  assert.match(line, /: not met \(skipped: forge not declared\), with an exception\./);
  for (const part of [EXCEPTION.where, EXCEPTION.reason, EXCEPTION.by, EXCEPTION.date, 'met outside the repository']) assert.ok(result.text.includes(part), `the result prints ${part}`);
  const r = record(ctx);
  assert.equal(r.result, 'pass-with-exceptions');
  // The item's own verdict stays what the assessment found.
  assert.deepEqual(r.items.find((i) => i.id === 'agent_sandboxing'), { id: 'agent_sandboxing', verdict: 'excepted', result: 'SKIP' });
  assert.deepEqual(r.exceptions, [EXCEPTION]);
});

test('an exception does not lift another item: one excepted and one not met is "not yet"', (t) => {
  const ctx = setup(t, { prepare: except({ exceptions: [EXCEPTION] }) });
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'FAIL', risk_scaled_approval: 'FAIL' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: not yet (4 of 6 items met, 1 with an exception)');
  assert.equal(record(ctx).result, 'not-yet');
});

test('an exception for an item that is met is printed as not needed, and the item stays met', (t) => {
  const ctx = setup(t, { prepare: except({ exceptions: [{ ...EXCEPTION, item: 'agents_md', kind: 'does-not-apply', where: undefined }] }) });
  const result = run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: pass');
  assert.match(result.out.find((l) => l.includes('(agents_md)')), /: met\. .*An exception is recorded but not needed/);
  assert.equal(record(ctx).items.find((i) => i.id === 'agents_md').verdict, 'met');
});

test('an exceptions file that is not tracked is not read, and the result says so', (t) => {
  const ctx = setup(t);
  mkdirSync(join(ctx.repo, '.ai-coder'), { recursive: true });
  writeFileSync(join(ctx.repo, EXCEPTIONS_PATH), JSON.stringify({ exceptions: [EXCEPTION] }));
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: not yet (5 of 6 items met)');
  assert.ok(result.err.includes(UNCOMMITTED), result.err.join(' | '));
});

const UNCOMMITTED = `warning: ${EXCEPTIONS_PATH} has changes that are not committed, so only the committed copy was read; commit it to have its exceptions count`;

test('an exceptions file that is only staged is not read', (t) => {
  const ctx = setup(t, {
    prepare: (repo) => {
      mkdirSync(join(repo, '.ai-coder'), { recursive: true });
      writeFileSync(join(repo, EXCEPTIONS_PATH), JSON.stringify({ exceptions: [EXCEPTION] }));
      execFileSync('git', ['add', EXCEPTIONS_PATH], { cwd: repo });
    },
  });
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: not yet (5 of 6 items met)');
  assert.ok(result.err.includes(UNCOMMITTED), result.err.join(' | '));
  assert.deepEqual(record(ctx).exceptions, []);
});

test('local edits to a committed exceptions file are not read: the committed copy is', (t) => {
  const edited = { ...EXCEPTION, item: 'risk_scaled_approval' };
  const ctx = setup(t, {
    prepare: (repo) => {
      except({ exceptions: [EXCEPTION] })(repo);
      writeFileSync(join(repo, EXCEPTIONS_PATH), JSON.stringify({ exceptions: [EXCEPTION, edited] }));
    },
  });
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP', risk_scaled_approval: 'FAIL' })), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.equal(result.out[0], 'on AI Coder: not yet (4 of 6 items met, 1 with an exception)');
  assert.ok(result.err.includes(UNCOMMITTED), result.err.join(' | '));
  assert.deepEqual(record(ctx).exceptions, [EXCEPTION]);
});

test('an exceptions file committed as a link is refused, not followed', (t) => {
  const ctx = setup(t, {
    prepare: (repo) => {
      mkdirSync(join(repo, '.ai-coder'), { recursive: true });
      writeFileSync(join(repo, 'elsewhere.json'), JSON.stringify({ exceptions: [EXCEPTION] }));
      symlinkSync('../elsewhere.json', join(repo, EXCEPTIONS_PATH));
      commit(repo, {}, 'linked exceptions');
    },
  });
  const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
  assert.equal(result.code, 1);
  assert.ok(result.err.includes(`${EXCEPTIONS_PATH} cannot be read from the commit: not a regular file in the commit`), result.err.join(' | '));
  assert.ok(!existsSync(join(ctx.repo, RECORD_PATH)));
});

test('no control or format character from the repository or the draft reaches the terminal', (t) => {
  // An exception field with a terminal escape, a bidirectional override or a tab is refused.
  for (const bad of ['x\u001b[1A\u001b[2Kon AI Coder: pass', 'a\u202eb', 'a\tb', 'a\u0085b']) {
    const ctx = setup(t, { prepare: except({ exceptions: [{ ...EXCEPTION, reason: bad }] }) });
    const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
    assert.equal(result.code, 1, JSON.stringify(bad));
    assert.ok(result.err.some((l) => /exceptions\[0\]\.reason must be a one-line text with no control characters/.test(l)), result.err.join(' | '));
  }
  // A summary in the draft with one is printed with the character written as its code.
  const ctx = setup(t);
  const filled = fill(ctx.draft);
  filled.verdicts.find((v) => v.criterion === 'agents_md').summary = 'found\u001b[2K it\u202e';
  const result = run(['minimum', write(ctx, filled), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.ok(result.out.every((l) => !/[\p{Cc}\p{Cf}]/u.test(l)), 'no control or format character printed');
  assert.match(result.text, /found\\u\{1b\}\[2K it\\u\{202e\}/);
});

test('a malformed exceptions file is refused, each problem named, and no record is written', (t) => {
  const cases = [
    ['not JSON', '{', /is not valid JSON/],
    ['not a list', { exceptions: {} }, /exceptions must be a list/],
    ['another key', { exceptions: [], note: 'x' }, /holds only an exceptions list/],
    ['an item not on the minimum', { exceptions: [{ ...EXCEPTION, item: 'lint_format' }] }, /exceptions\[0\]\.item must be one of agents_md, /],
    ['a bad kind', { exceptions: [{ ...EXCEPTION, kind: 'waived' }] }, /exceptions\[0\]\.kind must be met-elsewhere or does-not-apply/],
    ['met elsewhere with no where', { exceptions: [{ ...EXCEPTION, where: '' }] }, /exceptions\[0\]\.where must say where the item is met/],
    ['no reason', { exceptions: [{ ...EXCEPTION, reason: ' ' }] }, /exceptions\[0\]\.reason must be a one-line text/],
    ['no name', { exceptions: [{ ...EXCEPTION, by: undefined }] }, /exceptions\[0\]\.by must be a one-line text/],
    ['a reason on two lines', { exceptions: [{ ...EXCEPTION, reason: 'a\nb' }] }, /exceptions\[0\]\.reason must be a one-line text/],
    ['no date', { exceptions: [{ ...EXCEPTION, date: undefined }] }, /exceptions\[0\]\.date must be a date written YYYY-MM-DD/],
    ['a date that does not exist', { exceptions: [{ ...EXCEPTION, date: '2026-02-30' }] }, /exceptions\[0\]\.date must be a date written YYYY-MM-DD/],
    ['an unknown field', { exceptions: [{ ...EXCEPTION, expires: '2027-01-01' }] }, /exceptions\[0\] has a field an exception does not have: expires/],
    ['an item twice', { exceptions: [EXCEPTION, EXCEPTION] }, /exceptions\[1\] repeats the item agent_sandboxing/],
  ];
  for (const [name, value, message] of cases) {
    const ctx = setup(t, { prepare: except(value) });
    const result = run(['minimum', write(ctx, fill(ctx.draft, { agent_sandboxing: 'SKIP' })), '--repo', ctx.repo]);
    assert.equal(result.code, 1, name);
    assert.ok(result.err.some((l) => message.test(l)), `${name}: ${result.err.join(' | ')}`);
    assert.deepEqual(result.out, [], `${name}: no result is printed`);
    assert.ok(!existsSync(join(ctx.repo, RECORD_PATH)), `${name}: no record`);
  }
});

test('a draft that is not a valid minimum draft is refused with the validator\'s errors, and no record is written', (t) => {
  const ctx = setup(t);
  const unfilled = run(['minimum', ctx.draftPath, '--repo', ctx.repo]);
  assert.equal(unfilled.code, 1);
  assert.ok(unfilled.err.some((l) => /agents_md \(repository\): result must be PASS, FAIL or SKIP/.test(l)), unfilled.err.slice(0, 3).join(' | '));
  // A PASS with no holding way is refused as it is in a full run.
  const bad = fill(ctx.draft);
  bad.verdicts[0].disjuncts = [];
  const refused = run(['minimum', write(ctx, bad), '--repo', ctx.repo]);
  assert.equal(refused.code, 1);
  assert.ok(refused.err.some((l) => /PASS names no holding disjunct/.test(l)), refused.err.join(' | '));
  // A full draft is not a minimum draft: its other criteria are refused.
  const full = fill(ctx.draft);
  full.verdicts.push({ criterion: 'lint_format', app: 'svc', result: 'PASS', summary: 'x', disjuncts: [], overrides: [], skip: null, checked: [] });
  const extra = run(['minimum', write(ctx, full), '--repo', ctx.repo]);
  assert.equal(extra.code, 1);
  assert.ok(extra.err.some((l) => /names a criterion that is not in the table/.test(l)), extra.err.join(' | '));
  assert.ok(!existsSync(join(ctx.repo, RECORD_PATH)));
});

test('the record replaces an earlier one, and is never written through a link', (t) => {
  const ctx = setup(t);
  assert.equal(run(['minimum', write(ctx, fill(ctx.draft, { agents_md: 'FAIL' })), '--repo', ctx.repo]).code, 0);
  assert.equal(record(ctx).result, 'not-yet');
  assert.equal(run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]).code, 0);
  assert.equal(record(ctx).result, 'pass', 'the later run replaces the record');
  // A record path that is a link (a hostile repository can commit one) is refused, and its target untouched.
  const outside = join(ctx.dir, 'outside.json');
  writeFileSync(outside, 'untouched');
  rmSync(join(ctx.repo, RECORD_PATH));
  symlinkSync(outside, join(ctx.repo, RECORD_PATH));
  const linked = run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]);
  assert.equal(linked.code, 1);
  assert.ok(linked.err.some((l) => /is not a regular file/.test(l)), linked.err.join(' | '));
  assert.equal(readFileSync(outside, 'utf8'), 'untouched');
  assert.ok(lstatSync(join(ctx.repo, RECORD_PATH)).isSymbolicLink());
  // So is a record folder that is a link.
  rmSync(join(ctx.repo, '.ai-coder'), { recursive: true, force: true });
  mkdirSync(join(ctx.dir, 'elsewhere'));
  symlinkSync(join(ctx.dir, 'elsewhere'), join(ctx.repo, '.ai-coder'));
  const folder = run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]);
  assert.equal(folder.code, 1);
  assert.ok(folder.err.some((l) => /\.ai-coder is not a folder/.test(l)), folder.err.join(' | '));
  assert.ok(!existsSync(join(ctx.dir, 'elsewhere', 'minimum.json')));
});

test('a run on uncommitted changes says so, in the result and the record', (t) => {
  const ctx = setup(t, { prepare: (repo) => writeFileSync(join(repo, 'README.md'), '# changed\n') });
  const result = run(['minimum', write(ctx, fill(ctx.draft)), '--repo', ctx.repo]);
  assert.equal(result.code, 0, result.err.join('\n'));
  assert.ok(result.err.includes('warning: the checkout has uncommitted changes to tracked files, so the record describes them and not the commit alone'), result.err.join(' | '));
  assert.equal(record(ctx).revision.clean, false);
});

test('usage: minimum needs a draft and --repo', () => {
  for (const args of [['minimum'], ['minimum', 'x.json'], ['minimum', '--repo', 'r']]) assert.equal(run(args).code, 2, args.join(' '));
});
