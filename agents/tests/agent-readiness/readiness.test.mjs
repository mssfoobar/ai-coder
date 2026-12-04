// The helper's rules, one test per rule: the criteria table, validation, the
// inventory and selection, comparison, and reading a git checkout. Tests written
// with `scenario()` are named after the rule they pin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TABLE,
  SelectionError,
  buildInventory,
  checkTable,
  compareReports,
  computeMechanics,
  createReport,
  displayScore,
  gitTree,
  redactSecrets,
  renderMarkdown,
  scoreAxis,
  scoreReport,
  scopeTree,
  selectApplications,
  validateReport,
} from '../../skills/agent-readiness/scripts/readiness.mjs';
import {
  AUDIT,
  BASE,
  DECLARED,
  FORGE,
  TRACKER,
  WIDE,
  assertValid,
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
  scenario,
  skip,
  asFinished,
} from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
scenario('Excluded paths are ignored', () => {
  const tree = memTree({ ...BASE, 'package.json': '{}', 'legacy/Dockerfile': 'FROM x', 'legacy/package.json': '{}', 'legacy/a.ts': '', 'svc/vendor/x.go': '' });
  const seen = computeMechanics({ tree, audit: AUDIT });
  assert.ok(seen.inventory.some((a) => a.id === 'legacy'), 'control: without the exclusion, legacy is inventoried');
  assert.equal(seen.inventory.find((a) => a.id === 'svc').size, 2, 'control: without the exclusion, svc/vendor counts toward the size of svc');
  const excluded = computeMechanics({ tree, audit: { ...AUDIT, exclusions: ['legacy/', 'svc/vendor'] } });
  assert.ok(!excluded.inventory.some((a) => a.id === 'legacy'));
  assert.equal(excluded.inventory.find((a) => a.id === 'svc').size, 1, 'an excluded file counts toward no size');
  assert.deepEqual(Object.keys(excluded).sort(), ['inventory', 'selected'], 'the mechanics are the inventory and the selection');
});

// ── Scorer independent of improver ──────────────────────────────────────────

scenario('Rule stated where the assessor reads it', () => {
  const skill = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'SKILL.md'), 'utf8');
  const start = skill.indexOf('\n## Scorer independence\n');
  assert.ok(start >= 0, 'SKILL.md has a "## Scorer independence" section');
  const rest = skill.slice(start + 1);
  const end = rest.indexOf('\n## ', 3);
  const raw = end < 0 ? rest : rest.slice(0, end);
  const text = raw.replace(/\s+/g, ' ');
  for (const [what, pattern] of [
    ['an improving agent changes neither the table, the installed skill nor its references', /an agent improving the assessed repository's readiness must not change the criteria table, the installed skill or its references/i],
    ['nor finishes the report on its own changes', /must not finish the report on its own changes/i],
    ['a separate session finishes the report', /finished by a separate session that did not make the changes/i],
    ['nothing checks this', /nothing checks this/i],
  ]) assert.match(text, pattern, `SKILL.md states that ${what}`);
  // The skill ships to other repositories: the section names the installed skill and cites no path outside it.
  const skillDir = join(HERE, '..', '..', 'skills', 'agent-readiness');
  for (const [, span] of raw.matchAll(/`([^`]+)`/g)) {
    if (!/[/.]/.test(span) || span.startsWith('<installed skill>')) continue;
    assert.ok(existsSync(join(skillDir, span)), `the section cites ${span}, which the installed skill does not ship`);
  }
  for (const outside of ['docs/', '.github', 'GOVERNANCE', 'openspec', 'scripts/agentic-readiness-eval', 'agents/skills/', 'ops-hub']) assert.ok(!raw.includes(outside), `the section names ${outside}`);
});

// ── Criteria table ──────────────────────────────────────────────────────────

scenario('Bundled table counts', () => {
  const count = (scope) => TABLE.criteria.filter((c) => c.scope === scope).length;
  assert.deepEqual([TABLE.criteria.length, count('repo'), count('app'), TABLE.observations.length], [43, 25, 18, 3]);
  assert.equal(new Set(TABLE.criteria.map((c) => c.group)).size, 8, 'eight groups');
  for (const c of TABLE.criteria) {
    for (const field of ['reason', 'source', 'group']) assert.ok(typeof c[field] === 'string' && c[field].trim() !== '', `${c.id} has a ${field}`);
    assert.ok(!Object.hasOwn(c, 'axis') && !Object.hasOwn(c, 'section'), `${c.id} has no axis or section`);
  }
});

test('the bundled start-here list is the seven agreed criteria, in order, confirmed', () => {
  assert.deepEqual(TABLE.startHere, {
    status: 'confirmed',
    criteria: ['agents_md', 'tests_runnable', 'ci_checks_on_change', 'one_command_setup', 'independent_review', 'secrets_kept_out', 'agent_sandboxing'],
  });
});

test('no id or wording in the bundled table names the organisation it was forked from', () => {
  const text = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'references', 'criteria.json'), 'utf8');
  for (const word of ['aoh', 'Ops Hub', 'agilopshub', 'mssfoobar']) {
    assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `criteria.json contains ${word}`);
  }
});

const START_BASE = () => ({ tableVersion: '9.0', observations: [], criteria: [{ id: 'a', scope: 'repo', tag: 'tree', group: 'G', reason: 'x', source: 'x', disjuncts: [{ id: 'a.d1', text: 'x', where: 'in-tree', system: null }], overrides: [], skip: null }] });

test('checkTable accepts a table without startHere, and one whose startHere names its criteria', () => {
  assert.doesNotThrow(() => checkTable(START_BASE()));
  for (const status of ['proposed', 'confirmed']) assert.doesNotThrow(() => checkTable({ ...START_BASE(), startHere: { status, criteria: ['a'] } }), status);
});

test('checkTable rejects a startHere naming an unknown id, a repeated id, a bad status or an empty list', () => {
  const withStart = (startHere) => ({ ...START_BASE(), startHere });
  assert.throws(() => checkTable(withStart({ status: 'proposed', criteria: ['a', 'ghost'] })), /criteria table: startHere names ghost, which is not a criterion/);
  assert.throws(() => checkTable(withStart({ status: 'proposed', criteria: ['a', 'a'] })), /criteria table: startHere\.criteria repeats an id/);
  for (const status of ['draft', '', undefined, null, 1]) assert.throws(() => checkTable(withStart({ status, criteria: ['a'] })), /criteria table: startHere\.status must be proposed or confirmed/, String(status));
  for (const criteria of [[], undefined, 'a', { 0: 'a' }]) assert.throws(() => checkTable(withStart({ status: 'confirmed', criteria })), /criteria table: startHere\.criteria must be a non-empty array/, JSON.stringify(criteria));
  assert.throws(() => checkTable(withStart(null)), /criteria table: startHere\.status must be proposed or confirmed/, 'null is not "no startHere"');
});

test('checkTable rejects an empty title, and accepts a criterion without one', () => {
  const titled = (title) => { const t = START_BASE(); t.criteria[0].title = title; return t; };
  assert.doesNotThrow(() => checkTable(START_BASE()), 'no title');
  assert.doesNotThrow(() => checkTable(titled('A title')));
  for (const bad of ['', '   ', 3, null]) assert.throws(() => checkTable(titled(bad)), /criteria table: a: title must be a non-empty string/, JSON.stringify(bad));
});

test('checkTable rejects parts with a bad or repeated id, an empty text, or fewer than two, and accepts a criterion without parts', () => {
  const withParts = (parts) => { const t = START_BASE(); t.criteria[0].parts = parts; return t; };
  const good = [{ id: 'a.p1', text: 'one' }, { id: 'a.p2', text: 'two' }];
  assert.doesNotThrow(() => checkTable(START_BASE()), 'no parts');
  assert.doesNotThrow(() => checkTable(withParts(good)));
  for (const bad of [[], [good[0]], 'a.p1', null]) assert.throws(() => checkTable(withParts(bad)), /criteria table: a: parts must list at least two parts/, JSON.stringify(bad));
  for (const bad of [[good[0], { id: 'b.p2', text: 'x' }], [good[0], { id: 'a.p1', text: 'again' }], [good[0], { text: 'no id' }]]) assert.throws(() => checkTable(withParts(bad)), /criteria table: a: bad or repeated part id/, JSON.stringify(bad));
  for (const text of ['', '  ', 3]) assert.throws(() => checkTable(withParts([good[0], { id: 'a.p2', text }])), /criteria table: a\.p2: text must be a non-empty string/, JSON.stringify(text));
});

test('the bundled table gives parts to the seven merged criteria with several parts, and to no other', () => {
  const counts = Object.fromEntries(TABLE.criteria.filter((c) => c.parts).map((c) => [c.id, c.parts.length]));
  assert.deepEqual(counts, { lint_format: 2, monorepo_workspace: 2, one_command_setup: 3, reproducible_install: 2, production_signals: 5, secrets_kept_out: 3, merge_bar_documented: 2 });
  assert.equal(TABLE.criteria.find((c) => c.id === 'tests_runnable').parts, undefined, 'a test command with a matching test file is one condition, not parts');
  // Each way of a criterion with parts says how the parts count; no way still asks for every part.
  for (const c of TABLE.criteria.filter((x) => x.parts)) {
    for (const d of c.disjuncts) {
      assert.match(d.text, /at least one of the parts|Part 1 holds|meets part \d/i, d.id);
      assert.doesNotMatch(d.text, /all three|both parts|all of these|The FAIL names/i, d.id);
    }
  }
});

test('the bundled table is 1.2, and its minimum is the six agreed items (D580)', () => {
  assert.equal(TABLE.tableVersion, '1.2');
  assert.deepEqual(TABLE.minimum, { criteria: ['agents_md', 'tests_runnable', 'ownership_documented', 'secrets_kept_out', 'agent_sandboxing', 'risk_scaled_approval'] });
  // The minimum is a list beside the start-here list, not a change to it.
  assert.equal(TABLE.startHere.criteria.length, 7);
});

test('checkTable accepts a table without minimum, and one whose minimum names its criteria', () => {
  assert.doesNotThrow(() => checkTable(START_BASE()));
  assert.doesNotThrow(() => checkTable({ ...START_BASE(), minimum: { criteria: ['a'] } }));
});

test('checkTable rejects a minimum naming an unknown id, a repeated id, an empty list or another key', () => {
  const withMinimum = (minimum) => ({ ...START_BASE(), minimum });
  assert.throws(() => checkTable(withMinimum({ criteria: ['a', 'ghost'] })), /criteria table: minimum names ghost, which is not a criterion/);
  assert.throws(() => checkTable(withMinimum({ criteria: ['a', 'a'] })), /criteria table: minimum\.criteria repeats an id/);
  for (const criteria of [[], undefined, 'a', { 0: 'a' }]) assert.throws(() => checkTable(withMinimum({ criteria })), /criteria table: minimum\.criteria must be a non-empty array/, JSON.stringify(criteria));
  assert.throws(() => checkTable(withMinimum(null)), /criteria table: minimum must be an object with only a criteria list/, 'null is not "no minimum"');
  assert.throws(() => checkTable(withMinimum({ criteria: ['a'], status: 'confirmed' })), /criteria table: minimum must be an object with only a criteria list/);
});

test('table 1.2: agents_md fails when two root instruction files disagree (D581)', () => {
  const c = crit('agents_md');
  assert.deepEqual(c.overrides.map((o) => o.id), ['agents_md.o1']);
  const text = c.overrides[0].text;
  // Both files at the root, each with rules of its own, neither pointing to the other.
  for (const words of ['`AGENTS.md`', '`CLAUDE.md`', 'rules of its own', 'neither', 'imports', 'points to']) assert.ok(text.includes(words), `the override says ${words}`);
  // The two cases that are one document stay passes: an import or link, and a symbolic link.
  assert.match(text, /symbolic link/);
});

test('table 1.2: a code owners file counts in any common location, naming no forge (D581)', () => {
  const d1 = crit('ownership_documented').disjuncts[0];
  assert.equal(d1.id, 'ownership_documented.d1');
  for (const where of ['root', '`docs/`', '`.github/`', '`.gitlab/`']) assert.ok(d1.text.includes(where), `d1 names ${where}`);
  assert.match(d1.text, /folder at the root whose name starts with a dot/);
  assert.doesNotMatch(d1.text, /GitHub|GitLab|Bitbucket|Gitea/, 'the way names folders, not forges');
});

scenario('SKILL.md cites nothing it does not ship', () => {
  // The skill ships to repositories that have none of its home repository's
  // evaluation tooling, assessment documents or workflows.
  const skill = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'SKILL.md'), 'utf8');
  for (const path of ['scripts/agentic-readiness-eval/', 'docs/agentic-readiness/', '.github/']) assert.ok(!skill.includes(path), `SKILL.md names ${path}`);
});

scenario('Table version checked', () => {
  const ctx = complete();
  assertValid(ctx);
  ctx.report.tableVersion = '0.9';
  assert.match(errorsOf(ctx), new RegExp(`tableVersion must be ${TABLE.tableVersion.replace('.', '\\.')}`));
  delete ctx.report.tableVersion;
  assert.match(errorsOf(ctx), new RegExp(`tableVersion must be ${TABLE.tableVersion.replace('.', '\\.')}`));
});

scenario('Malformed report', () => {
  const { tree } = complete();
  for (const bad of [null, 42, { ...complete().report, verdicts: {} }, (() => { const r = complete().report; r.verdicts[0].disjuncts = 'x'; return r; })(),
    (() => { const r = complete().report; r.verdicts[0].disjuncts = [null]; return r; })(), (() => { const r = complete().report; r.audit.roots = [1]; return r; })(),
    (() => { const r = complete().report; r.inventory = [null]; return r; })(), (() => { const r = complete().report; delete r.inventory; return r; })()]) {
    let result;
    assert.doesNotThrow(() => { result = validateReport(bad, { table: TABLE, tree }); });
    assert.equal(result.valid, false);
    assert.ok(result.errors.length > 0);
  }
  const shape = validateReport({ ...complete().report, verdicts: {} }, { table: TABLE, tree }).errors.join('\n');
  assert.match(shape, /verdicts must be a list of entries/);
  assert.doesNotMatch(shape, /could not be checked/, 'a shape problem is named, not caught as an exception');
  // An exception anywhere inside validation is an invalid report, never a valid one.
  const ctx = complete();
  const throwing = { ...ctx.tree, get files() { throw new Error('boom'); } };
  const result = validateReport(ctx.report, { table: TABLE, tree: throwing });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /report could not be checked: boom/);
});

scenario('Criterion outside the table', () => {
  const ctx = complete();
  ctx.report.verdicts.push({ criterion: 'invented_criterion', app: null, result: 'PASS', disjuncts: [], overrides: [] });
  assert.match(errorsOf(ctx), /verdicts\[\d+\] names a criterion that is not in the table/);
});

scenario('Criterion missing from the report', () => {
  const ctx = complete();
  const appCriterion = firstWith((c) => c.scope === 'app').id;
  ctx.report.verdicts = ctx.report.verdicts.filter((v) => v.criterion !== 'pr_templates' && !(v.criterion === appCriterion && v.app === 'web'));
  rescore(ctx);
  const errors = errorsOf(ctx);
  assert.match(errors, /missing verdict for pr_templates/);
  assert.match(errors, new RegExp(`missing verdict for ${appCriterion} \\(web\\)`));
});

// ── Separate scores ─────────────────────────────────────────────────────────

scenario('One score only', () => {
  const ctx = complete();
  assert.deepEqual(Object.keys(ctx.report.scores), ['general']);
  assert.equal(ctx.report.scores.general.pass, ctx.report.verdicts.length);
  assert.ok(!('alignment' in ctx.report), 'a report records no alignment');
  assertValid(ctx);
  ctx.report.scores.combined = { ...ctx.report.scores.general };
  assert.match(errorsOf(ctx), /scores may hold only general/);
});

scenario('Audit scope recorded', () => {
  for (const field of ['roots', 'exclusions', 'hosted', 'verification']) {
    const ctx = complete();
    delete ctx.report.audit[field];
    assert.match(errorsOf(ctx), new RegExp(`audit\\.${field}`), `omitting audit.${field} must be rejected`);
  }
});

// ── Binary verdicts ─────────────────────────────────────────────────────────

scenario('PASS without a disjunct of the criterion', () => {
  const cases = [
    ['a foreign disjunct', [{ id: 'agents_md.d1', holds: true, found: 'present' }], /pr_templates \(repository\): disjuncts\[0\] is not a disjunct of pr_templates/],
    ['no disjuncts', [], /PASS names no holding disjunct/],
    ['holds: false', [{ id: 'pr_templates.d1', holds: false, found: 'present' }], /PASS names no holding disjunct/],
    ['nothing found', [{ id: 'pr_templates.d1', holds: true, found: '  ' }], /must say what was found/],
  ];
  for (const [name, disjuncts, error] of cases) {
    const ctx = complete();
    find(ctx.report, 'pr_templates').disjuncts = disjuncts;
    assert.match(errorsOf(ctx), error, name);
  }
  const overridden = complete();
  find(overridden.report, 'ownership_documented').overrides = ['ownership_documented.o1'];
  assert.match(errorsOf(overridden), /PASS with a triggered overriding condition/);
});

scenario('PASS on an undeclared hosted disjunct', () => {
  const ctx = complete({ audit: AUDIT });
  const c = crit('work_item_defined');
  assert.deepEqual(c.disjuncts.map((d) => [d.where, d.system]), [['hosted', 'tracker']], 'fixture: its only way to pass is in the tracker');
  const v = find(ctx.report, c.id);
  pass(v, c, new Set(['tracker']));
  rescore(ctx);
  assert.match(errorsOf(ctx), /work_item_defined\.d1 is in tracker, which the audit did not declare, so it cannot hold/);
  const declared = complete({ audit: { ...AUDIT, hosted: TRACKER } });
  assert.equal(find(declared.report, c.id).result, 'PASS', 'control: with the forge declared the same PASS is valid');
  assertValid(declared);
});

scenario('FAIL missing a disjunct', () => {
  const c = firstWith((x) => x.scope === 'repo' && x.disjuncts.length > 1 && x.disjuncts.every((d) => d.where === 'in-tree'));
  const ctx = complete();
  const v = find(ctx.report, c.id);
  fail(v, c);
  v.disjuncts = v.disjuncts.slice(1);
  rescore(ctx);
  assert.match(errorsOf(ctx), new RegExp(`FAIL does not report disjunct ${escape(c.disjuncts[0].id)}`));
  fail(v, c);
  v.disjuncts[1].found = '   ';
  rescore(ctx);
  assert.match(errorsOf(ctx), new RegExp(`FAIL does not report disjunct ${escape(c.disjuncts[1].id)}`));
  fail(v, c);
  rescore(ctx);
  assertValid(ctx);
});

scenario('FAIL by an overriding condition', () => {
  const c = crit('ownership_documented');
  assert.ok(c.overrides.length, 'ownership_documented carries an overriding FAIL condition');
  const ctx = complete();
  const v = find(ctx.report, c.id);
  fail(v, c);
  Object.assign(v.disjuncts[0], { holds: true, found: 'CODEOWNERS: * @TBD' });
  rescore(ctx);
  assert.match(errorsOf(ctx), /FAIL with a holding disjunct must list the overriding FAIL condition/);
  v.overrides = ['x'];
  assert.match(errorsOf(ctx), /overrides\[0\] is not an overriding condition of ownership_documented/);
  v.overrides = [c.overrides[0].id];
  assertValid(ctx);
});

scenario('Hosted disjunct not checked', () => {
  const c = firstWith((x) => x.scope === 'repo' && x.disjuncts.some((d) => d.where === 'hosted'));
  const ctx = complete({ audit: AUDIT });
  const v = find(ctx.report, c.id);
  fail(v, c);
  rescore(ctx);
  assertValid(ctx);
  const hosted = v.disjuncts.find((d) => d.system);
  const system = hosted.system;
  hosted.found = 'absent';
  assert.match(errorsOf(ctx), /must read "not checked" with system/, 'right system, wrong finding');
  hosted.found = 'not checked';
  delete hosted.system;
  assert.match(errorsOf(ctx), /must read "not checked" with system/, 'right finding, no system');
  hosted.system = system;
  assertValid(ctx);
});

scenario('Skip on a criterion not marked skippable', () => {
  const ctx = complete();
  Object.assign(find(ctx.report, 'pr_templates'), { result: 'SKIP', skip: { kind: 'does-not-apply', system: null }, disjuncts: [] });
  rescore(ctx);
  assert.match(errorsOf(ctx), /pr_templates \(repository\): skipped, but pr_templates is not skippable/);
});

scenario('Skip of the wrong kind', () => {
  const c = firstWith((x) => x.scope === 'repo' && x.skip?.kind === 'does-not-apply');
  const ctx = complete();
  Object.assign(find(ctx.report, c.id), { result: 'SKIP', disjuncts: [], skip: { kind: 'unreachability', system: 'forge' } });
  rescore(ctx);
  assert.match(errorsOf(ctx), /skip\.kind differs from the table's does-not-apply/);
  const withSystem = complete();
  Object.assign(find(withSystem.report, c.id), { result: 'SKIP', disjuncts: [], skip: { kind: 'does-not-apply', system: 'ghp_abcdefghijklmnopqrstuvwxyz0123' } });
  rescore(withSystem);
  assert.match(errorsOf(withSystem), /a does-not-apply skip names no system/);
});

// ── Declared reachability ───────────────────────────────────────────────────

scenario('Declaration recorded', () => {
  assert.deepEqual(createReport({ table: TABLE, tree: memTree(BASE), audit: AUDIT }).audit.hosted, []);
  assert.deepEqual(createReport({ table: TABLE, tree: memTree(BASE), audit: { ...AUDIT, hosted: FORGE } }).audit.hosted, FORGE);
  // A declared system's reachability is the assessor's to record when the run starts: the draft leaves it null until then.
  const unrecorded = [{ kind: 'forge', instance: 'https://github.com/example/repo' }];
  assert.deepEqual(createReport({ table: TABLE, tree: memTree(BASE), audit: { ...AUDIT, hosted: unrecorded } }).audit.hosted, [{ ...unrecorded[0], reachable: null }]);
  assert.deepEqual(unrecorded, [{ kind: 'forge', instance: 'https://github.com/example/repo' }], 'the audit given is not changed');
});

test('validation needs every declared system recorded as answering; a report finished without the record still renders', () => {
  const ctx = complete({ audit: DECLARED });
  assertValid(ctx);
  ctx.report.audit.hosted[1].reachable = false;
  assert.match(errorsOf(ctx), /^audit\.hosted\[1\]: the declared tracker did not answer when the run started, so no report is produced/m);
  delete ctx.report.audit.hosted[1].reachable;
  assert.match(errorsOf(ctx), /^audit\.hosted\[1\]: record whether the declared tracker answered when the run started/m);
  // A report finished before skill 0.21.1 records no reachability: the renderers read its shape only, and still render it.
  for (const h of ctx.report.audit.hosted) delete h.reachable;
  const finished = asFinished(ctx.report);
  assert.doesNotThrow(() => renderMarkdown(finished, { table: TABLE }));
});

test('three cases for a forge: undeclared is "not checked", declared and answering with no evidence is a FAIL, declared and not answering is refused', () => {
  const c = crit('independent_review');
  assert.ok(c.disjuncts.some((d) => d.where === 'hosted' && d.system === 'forge'), 'control: a criterion with a forge disjunct');
  // Undeclared: the forge disjunct reads "not checked", naming the forge.
  const undeclared = complete({ audit: AUDIT });
  fail(find(undeclared.report, c.id), c, new Set());
  rescore(undeclared);
  assertValid(undeclared);
  assert.ok(find(undeclared.report, c.id).disjuncts.some((d) => d.found === 'not checked' && d.system === 'forge'));
  // Declared and answering, no evidence: a FAIL with the forge disjunct read as absent.
  const answering = complete({ audit: { ...AUDIT, hosted: FORGE } });
  fail(find(answering.report, c.id), c, new Set(['forge']));
  rescore(answering);
  assertValid(answering);
  assert.ok(find(answering.report, c.id).disjuncts.every((d) => d.found === 'absent'));
  // Declared and not answering: the same FAIL is refused, naming the forge.
  answering.report.audit.hosted[0].reachable = false;
  assert.match(errorsOf(answering), /^audit\.hosted\[0\]: the declared forge did not answer when the run started, so no report is produced/m);
});

scenario('Skip names a declared system', () => {
  const ctx = complete({ audit: { ...AUDIT, hosted: FORGE } });
  const tracker = crit('work_item_defined');
  assert.ok(tracker.skip?.system === 'tracker');
  assertValid(ctx);
  assert.equal(find(ctx.report, tracker.id).result, 'SKIP', 'control: with only the forge declared, a tracker skip stays valid');
  const c = crit('independent_review');
  skip(find(ctx.report, c.id), c);
  rescore(ctx);
  assert.match(errorsOf(ctx), /skip names forge, which the audit declared/);
});

/** An unreachability skip counts as one non-passing entry and is listed under the one system its verdict named. */
function assertCouldNotCheck(ctx, id, system) {
  const score = ctx.report.scores.general;
  assert.deepEqual(score.criteria[id], { passed: 0, counted: 1 }, `${id}: the skip counts as an entry that does not pass`);
  assert.deepEqual(score.couldNotCheck.find((x) => x.criterion === id), { criterion: id, entries: 1, system }, `${id}: could-not-check names ${system}, not the table's list`);
  const lines = renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table }).split('\n').filter((l) => l.includes('  - not checked:'));
  assert.ok(lines.some((l) => l.replaceAll('\\', '').includes(`${id} (1 entry, ${system})`)), lines.join('\n'));
}

scenario('Skip on a criterion that needs two systems', () => {
  const c = crit('two_systems', WIDE);
  assert.deepEqual([c.disjuncts[0].system, c.skip.system], [['forge', 'tracker'], ['forge', 'tracker']], 'its pull requests are on the forge, their work items in the tracker');
  const forgeOnly = complete({ table: WIDE, audit: { ...AUDIT, hosted: FORGE } });
  const v = find(forgeOnly.report, c.id);
  assert.deepEqual([v.result, v.skip.system], ['SKIP', 'tracker'], 'control: with the tracker undeclared it skips, naming the tracker');
  assertValid(forgeOnly);
  assertCouldNotCheck(forgeOnly, c.id, 'tracker');
  v.skip.system = 'forge';
  assert.match(errorsOf(forgeOnly), /skip names forge, which the audit declared/);
  fail(v, c, new Set(['forge']));
  rescore(forgeOnly);
  assertValid(forgeOnly);
  assert.deepEqual(v.disjuncts.map((d) => [d.found, d.system]), [['not checked', 'tracker']], 'a FAIL leaves it "not checked", naming the undeclared tracker');
  v.disjuncts[0].system = 'forge';
  assert.match(errorsOf(forgeOnly), /hosted disjunct two_systems\.d1 is in undeclared tracker, so it must read "not checked" with system tracker/);
  pass(v, c);
  rescore(forgeOnly);
  assert.match(errorsOf(forgeOnly), /two_systems\.d1 is in tracker, which the audit did not declare, so it cannot hold/);
  // The other way round: only the tracker declared. The forge is listed first,
  // so a check that reads only the last listed system would miss it.
  const trackerOnly = complete({ table: WIDE, audit: { ...AUDIT, hosted: TRACKER } });
  const t = find(trackerOnly.report, c.id);
  assert.deepEqual([t.result, t.skip.system], ['SKIP', 'forge'], 'control: with the forge undeclared it skips, naming the forge');
  assertValid(trackerOnly);
  assertCouldNotCheck(trackerOnly, c.id, 'forge');
  pass(t, c);
  rescore(trackerOnly);
  assert.match(errorsOf(trackerOnly), /two_systems\.d1 is in forge, which the audit did not declare, so it cannot hold/);
  fail(t, c, new Set(['tracker']));
  rescore(trackerOnly);
  assertValid(trackerOnly);
  assert.deepEqual(t.disjuncts.map((d) => [d.found, d.system]), [['not checked', 'forge']]);
  t.disjuncts[0].system = 'tracker';
  assert.match(errorsOf(trackerOnly), /hosted disjunct two_systems\.d1 is in undeclared forge, so it must read "not checked" with system forge/);
  // Neither declared: either undeclared system may be named, the second listed
  // as well as the first.
  const neither = complete({ table: WIDE, audit: AUDIT });
  const n = find(neither.report, c.id);
  assert.equal(n.result, 'SKIP', 'control: with neither declared it skips');
  for (const system of ['forge', 'tracker']) {
    n.skip.system = system;
    rescore(neither);
    assertValid(neither);
  }
  fail(n, c);
  rescore(neither);
  for (const system of ['forge', 'tracker']) {
    n.disjuncts[0].system = system;
    rescore(neither);
    assertValid(neither);
  }
  n.disjuncts[0].system = 'history';
  assert.match(errorsOf(neither), /hosted disjunct two_systems\.d1 is in undeclared forge and tracker, so it must read "not checked" with system forge or tracker/);
  const both = complete({ table: WIDE, audit: DECLARED });
  assert.equal(find(both.report, c.id).result, 'PASS', 'control: with both declared it can pass');
  assertValid(both);
});

scenario('Does-not-apply skip after the reachability skip', () => {
  const c = crit('two_systems', WIDE);
  assert.deepEqual([c.skip.kind, c.thenSkip?.kind, c.thenSkip?.system], ['unreachability', 'does-not-apply', null], 'its table skips: reachability first, then does-not-apply');
  assert.match(c.thenSkip.condition, /agent-dispatched/);
  assert.ok(!TABLE.criteria.some((x) => x.thenSkip || Array.isArray(x.skip?.system)), 'the bundled table has no such criterion, so the fixture table adds one');
  const dnaSkip = (v) => Object.assign(v, { result: 'SKIP', summary: 'no merged pull request is agent-dispatched', disjuncts: [], overrides: [], skip: { kind: 'does-not-apply', system: null }, checked: [] });
  const both = complete({ table: WIDE, audit: DECLARED });
  const before = both.report.scores.general;
  dnaSkip(find(both.report, c.id));
  rescore(both);
  assertValid(both);
  const after = both.report.scores.general;
  assert.equal(after.criteria[c.id], undefined, 'a does-not-apply skip leaves the criterion unscored');
  assert.equal(Object.keys(after.criteria).length, Object.keys(before.criteria).length - 1, 'and out of the rate');
  assert.ok(!after.couldNotCheck.some((x) => x.criterion === c.id), 'and off the could-not-check list');
  find(both.report, c.id).skip.system = 'forge';
  assert.match(errorsOf(both), /a does-not-apply skip names no system/);
  // Reachability first: with either system undeclared the unreachability skip applies.
  for (const hosted of [FORGE, TRACKER, []]) {
    const ctx = complete({ table: WIDE, audit: { ...AUDIT, hosted } });
    dnaSkip(find(ctx.report, c.id));
    rescore(ctx);
    assert.match(errorsOf(ctx), /two_systems \(repository\): skipped as does-not-apply, but (forge|tracker)( and tracker)? (was|were) not declared, so its unreachability skip applies first/, JSON.stringify(hosted));
  }
  // A criterion whose only skip is unreachability still has no does-not-apply skip.
  const only = crit('work_item_defined');
  assert.equal(only.thenSkip ?? null, null);
  dnaSkip(find(both.report, only.id));
  find(both.report, c.id).skip.system = null;
  rescore(both);
  assert.match(errorsOf(both), /work_item_defined \(repository\): skip\.kind differs from the table's unreachability/);
});

test('the table allows a second skip only as a does-not-apply skip after an unreachability skip', () => {
  const base = crit('two_systems', WIDE);
  const tableWith = (fields) => ({ tableVersion: '9.0', observations: [], criteria: [{ ...base, ...fields }] });
  const dna = { kind: 'does-not-apply', system: null, condition: 'x' };
  assert.doesNotThrow(() => checkTable(tableWith({})), 'control: the fixture entry');
  assert.doesNotThrow(() => checkTable(tableWith({ thenSkip: null })), 'control: no second skip');
  assert.throws(() => checkTable(tableWith({ thenSkip: { ...base.skip } })), /two_systems: thenSkip must be a does-not-apply skip/);
  assert.throws(() => checkTable(tableWith({ thenSkip: { ...dna, system: 'forge' } })), /two_systems: thenSkip must be a does-not-apply skip/);
  assert.throws(() => checkTable(tableWith({ skip: dna, thenSkip: dna })), /two_systems: thenSkip follows an unreachability skip/);
  assert.throws(() => checkTable(tableWith({ skip: null, thenSkip: dna })), /two_systems: thenSkip follows an unreachability skip/);
});

test('the table refuses a system list that is not two or more distinct hosted systems', () => {
  const base = crit('two_systems', WIDE);
  const withSystems = (disjunct, skipSystem) => ({
    tableVersion: '9.0',
    observations: [],
    criteria: [{ ...base, disjuncts: [{ ...base.disjuncts[0], system: disjunct }], skip: { ...base.skip, system: skipSystem } }],
  });
  assert.doesNotThrow(() => checkTable(withSystems(['forge', 'tracker'], ['forge', 'tracker'])), 'control: both hosted systems');
  for (const bad of [['forge'], ['forge', 'history'], ['forge', 'forge']]) {
    assert.throws(() => checkTable(withSystems(bad, ['forge', 'tracker'])), /two_systems\.d1: system does not match where/, `hosted disjunct ${JSON.stringify(bad)}`);
    assert.throws(() => checkTable(withSystems(['forge', 'tracker'], bad)), /two_systems: skip system does not match kind/, `unreachability skip ${JSON.stringify(bad)}`);
  }
});

scenario('Skip names the wrong system', () => {
  const ctx = complete({ table: WIDE, audit: AUDIT });
  const c = crit('history_check', WIDE);
  const v = find(ctx.report, c.id);
  skip(v, c);
  v.skip.system = 'forge';
  rescore(ctx);
  assert.match(errorsOf(ctx), /skip\.system differs from the table's skip for history_check, which names history/);
});

// ── Application selection ───────────────────────────────────────────────────

const ids = (inventory) => inventory.map((a) => a.id);
const app = (id, stack, size) => ({ id, dir: id, stack, size, sampleable: size > 0, developerAdded: false });

scenario('Inventory from build files', () => {
  const tree = memTree({ 'svc/Dockerfile': '', 'svc/docker/db/Dockerfile': '', 'web/Dockerfile': '', 'tests/fake/Dockerfile': '' });
  assert.deepEqual(ids(buildInventory(tree)), ['svc', 'web']);
});

// ── the root application, when nothing else is one ──────────────────────────

test('no build file and no developer-added directory: the repository is one application at its root', () => {
  const tree = memTree({ 'README.md': '', 'go.mod': 'module lib', 'lib.go': '', 'internal/x.go': '', 'docs/guide.md': '' });
  assert.deepEqual(buildInventory(tree), [{ id: '.', dir: '.', developerAdded: false, stack: 'go', size: 2, sampleable: true }]);
  const mech = computeMechanics({ tree, audit: AUDIT });
  assert.deepEqual([mech.selected, mech.inventory.map((a) => a.selection)], [['.'], ['all-sampleable']]);
  // A whole report on it: one entry per application criterion, for the root, and it validates.
  const ctx = complete({ files: { 'README.md': '', 'package.json': '{}', 'src/index.ts': '' } });
  assert.deepEqual(ctx.report.inventory.map((a) => [a.id, a.dir, a.stack, a.size, a.selection]), [['.', '.', 'node', 1, 'all-sampleable']]);
  const appCriteria = TABLE.criteria.filter((c) => c.scope === 'app');
  assert.deepEqual(ctx.report.verdicts.filter((v) => v.app !== null).map((v) => [v.criterion, v.app]), appCriteria.map((c) => [c.id, '.']));
  assertValid(ctx);
  assert.match(renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table }), /\| \. \| node \| 1 \| yes \| all-sampleable \|/);
  // With no code either, the root is inventoried and not selected, as any application with no code.
  const empty = computeMechanics({ tree: memTree({ 'README.md': '' }), audit: AUDIT });
  assert.deepEqual([empty.inventory.map((a) => [a.id, a.sampleable, a.selection]), empty.selected], [[['.', false, 'not-selected']], []]);
});

test('a build file beside code means no root fallback; one beside no code leaves the root as the application with the code', () => {
  for (const [name, files, expected] of [
    ['in a subdirectory', { 'main.go': '', 'svc/Dockerfile': '', 'svc/x.go': '' }, ['svc']],
    ['deep in the tree, beside code', { 'main.go': '', 'a/b/c/Containerfile': '', 'a/b/c/x.go': '' }, ['a/b/c']],
    ['a named build file beside code', { 'main.go': '', 'img/api.Dockerfile': '', 'img/x.py': '' }, ['img']],
    // The reviewer's case: the only build file sits in a directory with no code, so the code at the root would not be assessed at all.
    ['docker/Dockerfile, code in src', { 'src/main.go': '', 'docker/Dockerfile': '' }, ['docker', '.']],
    ['no code anywhere', { 'README.md': '', 'docker/Dockerfile': '' }, ['docker']],
    ['at the root itself', { 'main.go': '', 'Dockerfile': '' }, ['.']],
  ]) assert.deepEqual(ids(buildInventory(memTree(files))), expected, name);
  // The root found by its own build file is the build-file rule's, with the size of what no other application holds.
  const both = buildInventory(memTree({ 'main.go': '', 'Dockerfile': '', 'svc/Dockerfile': '', 'svc/x.go': '', 'svc/y.go': '' }));
  assert.deepEqual(both.map((a) => [a.id, a.size]), [['.', 1], ['svc', 2]]);
  // Control: a build file only under an excluded word (a fixture, a template) is no application, so the root is one.
  assert.deepEqual(ids(buildInventory(memTree({ 'main.go': '', 'tests/fixtures/Dockerfile': '', 'worker-template/Dockerfile': '' }))), ['.']);
});

test('a developer-added directory means no root fallback', () => {
  const tree = memTree({ 'README.md': '', 'main.go': '', 'tools/gen/main.go': '' });
  assert.deepEqual(ids(buildInventory(tree)), ['.'], 'control: without it, the root');
  const inv = buildInventory(tree, { developerAdded: ['tools/gen'] });
  assert.deepEqual(inv.map((a) => [a.id, a.developerAdded, a.size]), [['tools/gen', true, 1]], 'only the directory the developer added');
  const mech = computeMechanics({ tree, audit: { ...AUDIT, developerAdded: ['tools/gen'] } });
  assert.deepEqual(mech.selected, ['tools/gen']);
  // A developer-added directory outside the audit scope adds nothing, so the fallback applies again.
  const outside = computeMechanics({ tree, audit: { ...AUDIT, exclusions: ['tools'], developerAdded: ['tools/gen'] } });
  assert.deepEqual(outside.inventory.map((a) => a.id), ['.']);
});

test('the root out of the audit scope: no application', () => {
  const tree = memTree({ 'README.md': '', 'lib/a.go': '', 'cmd/main.go': '' });
  assert.deepEqual(computeMechanics({ tree, audit: AUDIT }).inventory.map((a) => [a.id, a.size]), [['.', 2]], 'control: with the root in scope, the root');
  // Out of scope: excluded, or under no root at all.
  for (const audit of [{ ...AUDIT, exclusions: ['.'] }, { ...AUDIT, roots: [] }]) {
    const mech = computeMechanics({ tree, audit });
    assert.deepEqual([mech.inventory, mech.selected], [[], []], JSON.stringify(audit));
  }
  assert.deepEqual(buildInventory(tree, { inScope: () => false }), []);
  assert.deepEqual(buildInventory(tree, { inScope: (dir) => dir !== '.' }), [], 'only the root is asked about');
  // A root narrower than the repository is inside the root directory, so the root is still in scope (as a
  // developer-added `.` is): the application is the root, and only the files in scope count toward its size.
  for (const [roots, size] of [[['lib'], 1], [['lib', 'cmd'], 2], [['README.md'], 0]]) {
    const mech = computeMechanics({ tree, audit: { ...AUDIT, roots } });
    assert.deepEqual(mech.inventory.map((a) => [a.id, a.size]), [['.', size]], JSON.stringify(roots));
  }
  // A report with no application still validates: repository criteria only.
  const ctx = complete({ files: { 'README.md': '', 'docs/a.md': '' } });
  assert.deepEqual(ctx.report.inventory.map((a) => [a.id, a.selection]), [['.', 'not-selected']]);
  assert.ok(ctx.report.verdicts.length > 0 && ctx.report.verdicts.every((v) => v.app === null));
  assertValid(ctx);
});

test('a report that leaves the root application out, or adds one the rule does not find, is refused', () => {
  const ctx = complete({ files: { 'README.md': '', 'main.go': '' } });
  ctx.report.inventory = [];
  ctx.report.verdicts = ctx.report.verdicts.filter((v) => v.app === null);
  rescore(ctx);
  assert.match(errorsOf(ctx), /inventory omits \./);
  const built = complete();
  built.report.inventory.push({ id: '.', dir: '.', developerAdded: false, stack: 'other', size: 0, sampleable: false, selection: 'not-selected' });
  assert.match(errorsOf(built), /inventory\[2\] names an application the inventory rule does not find/);
});

scenario('Two build files in one directory', () => {
  const inv = buildInventory(memTree({ 'wfe/a.Dockerfile': '', 'wfe/b.Dockerfile': '', 'wfe/main.go': '', 'wfe/run.go': '' }));
  assert.deepEqual(ids(inv), ['wfe#a.Dockerfile', 'wfe#b.Dockerfile']);
  assert.deepEqual(inv.map((a) => a.size), [2, 2]);
});

scenario('Service with a task-runner manifest', () => {
  const [svc] = buildInventory(memTree({ 'svc/Dockerfile': '', 'svc/go.mod': '', 'svc/package.json': '{}' }));
  assert.equal(svc.stack, 'go');
});

scenario('Documentation does not count toward size', () => {
  const inv = buildInventory(memTree({
    'a/Dockerfile': '', 'a/x.ts': '', 'b/Dockerfile': '', 'b/x.ts': '',
    'b/README.md': '', 'b/docs/one.md': '', 'b/docs/two.mdx': '', 'b/docs/three.MD': '',
  }));
  assert.deepEqual(inv.map((a) => a.size), [1, 1]);
});

scenario('Template directory excluded', () => {
  assert.deepEqual(ids(buildInventory(memTree({ 'svc/Dockerfile': '', 'worker-template/Dockerfile': '' }))), ['svc']);
});

scenario('Developer-added application nested in an inventoried one', () => {
  const inv = buildInventory(memTree({ 'svc/Dockerfile': '', 'svc/main.go': '', 'svc/site/index.ts': '', 'svc/site/b.ts': '' }), { developerAdded: ['svc/site'] });
  const by = Object.fromEntries(inv.map((a) => [a.id, a]));
  assert.equal(by.svc.size, 1);
  assert.equal(by['svc/site'].size, 2);
  assert.ok(by.svc.sampleable && by['svc/site'].sampleable);
  const { selection } = selectApplications(inv);
  assert.deepEqual([selection.svc, selection['svc/site']], ['all-sampleable', 'all-sampleable'], 'both are selected');
  assert.equal(by['svc/site'].developerAdded, true);
});

scenario('Developer-added directory outside the audit scope', () => {
  const files = memTree({ ...BASE, 'legacy/site/a.ts': '', 'svc/extra.go': '' });
  const excluded = computeMechanics({ tree: files, audit: { ...AUDIT, exclusions: ['legacy'], developerAdded: ['legacy/site'] } });
  assert.ok(!excluded.inventory.some((a) => a.id === 'legacy/site'));
  const rooted = computeMechanics({ tree: files, audit: { ...AUDIT, roots: ['svc'], developerAdded: ['legacy/site'] } });
  assert.ok(!rooted.inventory.some((a) => a.id === 'legacy/site'));
  const control = computeMechanics({ tree: files, audit: { ...AUDIT, developerAdded: ['legacy/site'] } });
  assert.ok(control.inventory.some((a) => a.id === 'legacy/site' && a.developerAdded), 'control: in scope, it is added');
  const again = computeMechanics({ tree: files, audit: { ...AUDIT, developerAdded: ['./svc'] } });
  assert.deepEqual(again.inventory.filter((a) => a.dir === 'svc').map((a) => [a.id, a.stack, a.developerAdded]), [['svc', 'go', false]]);
  assert.ok(!again.inventory.some((a) => a.id.startsWith('./')), 'a leading ./ is ignored');
  const root = computeMechanics({ tree: memTree({ 'a.ts': '' }), audit: { ...AUDIT, developerAdded: ['./'] } });
  assert.deepEqual(root.inventory.map((a) => [a.id, a.size]), [['.', 1]], './ names the repository root');
  const twoImages = computeMechanics({ tree: memTree({ 'wfe/a.Dockerfile': '', 'wfe/b.Dockerfile': '', 'wfe/x.go': '' }), audit: { ...AUDIT, developerAdded: ['wfe'] } });
  assert.deepEqual(twoImages.inventory.map((a) => a.id), ['wfe#a.Dockerfile', 'wfe#b.Dockerfile'], 'a directory the rule already found is not added again');
});

scenario('Duplicate application identifiers', () => {
  const tree = memTree({ 'x/Dockerfile': '', 'x/a.Dockerfile': '', 'x#Dockerfile/Dockerfile': '' });
  assert.throws(() => buildInventory(tree), (err) => err instanceof SelectionError && /x#Dockerfile/.test(err.message));
});

scenario('Monorepo with no selection', () => {
  // Equivalence classes: sampleable in several stacks, sampleable in one, size 0.
  const inv = [app('e', 'jvm', 1), app('a', 'go', 5), app('b', 'go', 4), app('zero', 'other', 0), app('c', 'node', 3), app('d', 'node', 2)];
  const { selected, selection } = selectApplications(inv);
  assert.deepEqual(selected, ['a', 'b', 'c', 'd', 'e'], 'every sampleable application, in byte order of identifier');
  for (const id of selected) assert.equal(selection[id], 'all-sampleable');
  assert.equal(selection.zero, 'not-selected');
  // Boundary: one sampleable application is selected; more than the old default of 3 are all selected.
  assert.deepEqual(selectApplications([app('only', 'go', 1)]).selected, ['only']);
  const many = Array.from({ length: 18 }, (_, i) => app(`m${String(i).padStart(2, '0')}`, i % 2 ? 'go' : 'node', i + 1));
  assert.equal(selectApplications(many).selected.length, 18);
});

scenario('Same inventory, same selection', () => {
  const files = { 'a/Dockerfile': '', 'a/go.mod': '', 'a/x.go': '', 'b/Dockerfile': '', 'b/go.mod': '', 'b/x.go': '', 'b/y.go': '', 'c/Dockerfile': '', 'c/package.json': '', 'c/i.ts': '', 'd/Dockerfile': '', 'd/pom.xml': '', 'd/A.java': '' };
  const first = selectApplications(buildInventory(memTree(files)));
  const reversed = { files: Object.keys(files).reverse(), read: () => null };
  assert.deepEqual(selectApplications(buildInventory(reversed)), first);
  assert.deepEqual(first.selected, ['a', 'b', 'c', 'd']);
  const tied = [app('x', 'rust', 1), app('g', 'go', 1), app('n', 'node', 1), app('j', 'jvm', 1)];
  assert.deepEqual(selectApplications([...tied].reverse()), selectApplications(tied));
});

scenario('Application with no code', () => {
  const inv = [app('g1', 'go', 5), app('g0', 'go', 0), app('n1', 'node', 1)];
  const { selected, selection } = selectApplications(inv);
  assert.deepEqual(selected, ['g1', 'n1'], 'size 0 is the boundary: not selected; size 1 is selected');
  assert.equal(selection.g0, 'not-selected');
  assert.equal(buildInventory(memTree({ 'img/Dockerfile': '' }))[0].sampleable, false);
  const ctx = complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' } });
  assert.deepEqual(ctx.report.inventory.map((a) => [a.id, a.selection]), [['img', 'not-selected'], ['svc', 'all-sampleable'], ['web', 'all-sampleable']]);
  assert.ok(!ctx.report.verdicts.some((v) => v.app === 'img'), 'no entries for an application with no code');
  assertValid(ctx);
});

scenario('Sample size is not an input', () => {
  for (const sampleSize of [3, 1, 0, -1, null, '3', undefined]) {
    const why = `sample size ${String(sampleSize)}`;
    assert.throws(() => selectApplications([app('a', 'go', 1)], { sampleSize }), (err) => err instanceof SelectionError && /sampleSize is no longer a selection input/.test(err.message), why);
    assert.throws(() => selectApplications([app('a', 'go', 1)], { sampleSize, named: ['a'] }), SelectionError, `with names, ${why}`);
    assert.throws(() => createReport({ table: TABLE, tree: memTree(BASE), audit: AUDIT, sampleSize }), SelectionError, `createReport, ${why}`);
  }
  assert.ok(!('sampleSize' in createReport({ table: TABLE, tree: memTree(BASE), audit: AUDIT })), 'a new report records no sample size');
  // A draft that carries one is refused, naming the field.
  const ctx = complete();
  ctx.report.sampleSize = 3;
  assert.match(errorsOf(ctx), /selection: sampleSize is no longer a selection input/);
});

scenario('Developer names applications', () => {
  const inv = [app('a', 'go', 3), app('b', 'node', 2), app('empty', 'other', 0)];
  const { selected, selection } = selectApplications(inv, { named: ['empty', 'b'] });
  assert.deepEqual(selected, ['empty', 'b']);
  assert.deepEqual([selection.empty, selection.b, selection.a], ['developer-selected', 'developer-selected', 'not-selected']);
});

scenario('Named directory builds several applications', () => {
  const inv = buildInventory(memTree({ 'wfe/a.Dockerfile': '', 'wfe/b.Dockerfile': '', 'wfe/x.go': '', 'wfe/tools/t.go': '' }), { developerAdded: ['wfe/tools'] });
  assert.ok(inv.some((a) => a.id === 'wfe/tools'), 'control: wfe/tools is an application');
  assert.deepEqual(selectApplications(inv, { named: ['wfe'] }).selected, ['wfe#a.Dockerfile', 'wfe#b.Dockerfile']);
});

scenario('Named application is not in the inventory', () => {
  assert.throws(() => selectApplications([app('a', 'go', 1)], { named: ['a', 'ghost'] }), (err) => err instanceof SelectionError && /no inventoried application matches: named\[1\]$/.test(err.message));
});

scenario('Application named twice', () => {
  const inv = buildInventory(memTree({ 'wfe/a.Dockerfile': '', 'wfe/b.Dockerfile': '', 'svc/Dockerfile': '' }));
  assert.throws(() => selectApplications(inv, { named: ['svc', 'svc'] }), SelectionError);
  assert.throws(() => selectApplications(inv, { named: ['wfe', 'wfe#a.Dockerfile'] }), SelectionError);
});

scenario('No sampleable applications', () => {
  const ctx = complete({ files: { 'README.md': '', 'img/Dockerfile': 'FROM x' } });
  assert.deepEqual(ctx.report.inventory.map((a) => [a.id, a.sampleable, a.selection]), [['img', false, 'not-selected']]);
  assert.ok(!ctx.report.verdicts.some((v) => v.app !== null), 'no application-scope entries');
  assertValid(ctx);
  assert.match(renderMarkdown(asFinished(ctx.report, ctx.table), { table: ctx.table }), /\| img \| other \| 0 \| no \| not-selected \|/);
});

scenario('Report scores other applications', () => {
  const ctx = complete({ named: ['svc'] });
  const c = firstWith((x) => x.scope === 'app');
  const v = { criterion: c.id, app: 'web' };
  pass(v, c);
  ctx.report.verdicts.push(v);
  assert.match(errorsOf(ctx), new RegExp(`verdicts\\[\\d+\\] \\(${c.id}\\) does not name a selected application`));
});

scenario('Inventory listed in full', () => {
  const omitted = complete();
  omitted.report.inventory = omitted.report.inventory.filter((a) => a.id !== 'web');
  assert.match(errorsOf(omitted), /inventory omits web/);
  const wrong = complete();
  wrong.report.inventory[0].size += 10;
  assert.match(errorsOf(wrong), /inventory svc\.size differs from the recomputed/);
  for (const [field, value] of [['stack', 'node'], ['sampleable', false], ['selection', 'not-selected'], ['developerAdded', true]]) {
    const ctx = complete();
    ctx.report.inventory.find((a) => a.id === 'svc')[field] = value;
    assert.match(errorsOf(ctx), new RegExp(`inventory svc\\.${field} differs from the recomputed`), field);
  }
  // Relabelling a failing application out of the selection cannot launder its FAILs.
  const laundered = complete();
  for (const v of laundered.report.verdicts.filter((x) => x.app === 'svc')) fail(v, crit(v.criterion), new Set(['forge', 'tracker']));
  laundered.report.inventory.find((a) => a.id === 'svc').selection = 'not-selected';
  laundered.report.verdicts = laundered.report.verdicts.filter((x) => x.app !== 'svc');
  rescore(laundered);
  assert.match(errorsOf(laundered), /missing verdict for .* \(svc\)/);
  const duplicated = complete();
  duplicated.report.inventory.push({ ...duplicated.report.inventory[0] });
  assert.match(errorsOf(duplicated), /inventory\[\d+\] repeats an application id/);
});

// ── Scoring and levels ──────────────────────────────────────────────────────

scenario('Observation missing', () => {
  const missing = complete();
  missing.report.observations.shift();
  assert.match(errorsOf(missing), /observation .* is missing/);
  const empty = complete();
  empty.report.observations[0].evidence = [];
  assert.match(errorsOf(empty), /has no evidence entry/);
});

scenario('Observation carries a verdict', () => {
  const ctx = complete();
  ctx.report.observations[0].result = 'PASS';
  assert.match(errorsOf(ctx), /carries a verdict/);
  const other = complete();
  other.report.observations[0].verdict = 'FAIL';
  assert.match(errorsOf(other), /carries a verdict/);
});

// ── Developer-selected remediation ──────────────────────────────────────────

// The fields a proposal needs besides the FAIL it names (references/remediation.md).
const PROPOSAL_FIELDS = Object.freeze({ kind: 'document', acceptance: 'the criterion passes', effort: 'small', requiresReview: false, riskTrigger: 'none' });

scenario('Proposal without a failure', () => {
  const ctx = complete();
  ctx.report.proposals = [{ criterion: 'pr_templates', summary: 'add a template', ...PROPOSAL_FIELDS }];
  assert.match(errorsOf(ctx), /proposals\[0\] names no FAIL/);

  const appCriterion = firstWith((c) => c.scope === 'app');
  fail(find(ctx.report, appCriterion.id, 'web'), appCriterion);
  rescore(ctx);
  ctx.report.proposals = [{ criterion: appCriterion.id, moves: ['svc'], summary: 'fix it', ...PROPOSAL_FIELDS }];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves\[0\] is not an application whose .* verdict in this report is FAIL/);
  ctx.report.proposals = [{ criterion: appCriterion.id, moves: ['web'], summary: 'fix it', ...PROPOSAL_FIELDS }];
  assertValid(ctx);
  fail(find(ctx.report, 'pr_templates'), crit('pr_templates'));
  rescore(ctx);
  ctx.report.proposals = [{ criterion: 'pr_templates', moves: ['web'], summary: 'add a template', ...PROPOSAL_FIELDS }];
  assert.match(errorsOf(ctx), /proposals\[0\]\.moves: pr_templates is repository-scope/);
});

// ── Portable local reports ──────────────────────────────────────────────────

// ── Comparable results ──────────────────────────────────────────────────────

scenario('Methodology changes', () => {
  const a = complete().report;
  const b = complete({ audit: AUDIT, named: ['svc'] }).report;
  const diff = compareReports(a, b);
  assert.equal(diff.equivalent, false);
  assert.deepEqual(diff.differences.map((d) => d.facet), ['declared hosted systems', 'selected applications', 'selection method']);
  assert.ok(!('delta' in diff), 'a non-equivalent comparison states no improvement or regression');
  const variants = [
    ['table version', (r) => { r.tableVersion = '9.9'; }],
    ['audit roots', (r) => { r.audit.roots = ['svc']; }],
    ['audit exclusions', (r) => { r.audit.exclusions = ['web']; }],
    ['verification scope', (r) => { r.audit.verification = { commands: ['npm test'] }; }],
  ];
  for (const [facet, change] of variants) {
    const other = complete().report;
    change(other);
    const d = compareReports(a, other);
    assert.deepEqual([d.equivalent, d.differences.map((x) => x.facet)], [false, [facet]], facet);
  }
  const same = compareReports(a, complete().report);
  assert.equal(same.equivalent, true);
  assert.deepEqual(same.delta.general, { level: 0, rate: { from: '100.0%', to: '100.0%' }, pass: 0, fail: 0 });
});

scenario('A named selection and a full run are not comparable', () => {
  const full = complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' } }).report;
  // A named subset is a focused run: not comparable with a full one, even when it names every application.
  const named = complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' }, named: ['svc', 'web'] }).report;
  for (const [left, right] of [[named, full], [full, named]]) {
    const diff = compareReports(left, right);
    assert.equal(diff.equivalent, false);
    assert.deepEqual(diff.differences.map((d) => d.facet), ['selection method']);
    assert.ok(!('delta' in diff));
  }
  assert.deepEqual(compareReports(named, full).differences[0], { facet: 'selection method', left: 'named', right: 'every application with code' });
  const one = complete({ files: { ...BASE, 'img/Dockerfile': 'FROM x' }, named: ['svc'] }).report;
  assert.deepEqual(compareReports(one, full).differences.map((d) => d.facet), ['selected applications', 'selection method']);
  assert.equal(compareReports(full, structuredClone(full)).equivalent, true, 'control: two full runs compare');
});

scenario('Repository git configuration runs nothing', () => {
  const repo = gitRepo({ 'a.txt': 'x' });
  const marker = join(repo, 'PWNED');
  try {
    execFileSync('git', ['add', 'a.txt'], { cwd: repo });
    execFileSync('git', ['config', 'core.fsmonitor', `touch '${marker}'; false`], { cwd: repo });
    assert.deepEqual(gitTree(repo).files, ['a.txt']);
    assert.equal(existsSync(marker), false, 'core.fsmonitor must not run');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

scenario('Symlink to an untracked file', () => {
  const outside = mkdtempSync(join(tmpdir(), 'readiness-outside-'));
  const repo = gitRepo({ 'inside.txt': 'INSIDE', '.env': 'SECRET=hunter2' });
  try {
    writeFileSync(join(outside, 'id_rsa'), 'PRIVATE');
    symlinkSync(join(outside, 'id_rsa'), join(repo, 'leak'));
    symlinkSync('.env', join(repo, 'envlink'));
    symlinkSync('.git/config', join(repo, 'gitcfg'));
    symlinkSync('inside.txt', join(repo, 'alias'));
    execFileSync('git', ['add', 'inside.txt', 'leak', 'envlink', 'gitcfg', 'alias'], { cwd: repo });
    const tree = gitTree(repo);
    assert.deepEqual([...tree.files].sort(), ['alias', 'envlink', 'gitcfg', 'inside.txt', 'leak']);
    for (const link of ['leak', 'envlink', 'gitcfg']) {
      assert.equal(tree.read(link), null, `${link} must not be read`);
      assert.equal(tree.readError(link), 'resolves outside the tracked files');
    }
    assert.equal(tree.read('alias'), 'INSIDE', 'a link to another tracked file still reads');
    writeFileSync(join(repo, '..foo'), 'DOTS');
    symlinkSync('..foo', join(repo, 'dotlink'));
    execFileSync('git', ['add', '..foo', 'dotlink'], { cwd: repo });
    assert.equal(gitTree(repo).read('dotlink'), 'DOTS', 'a tracked file named ..foo is inside the repository');
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

scenario('History skip on a full clone', () => {
  const c = crit('history_check', WIDE);
  const onFull = complete({ table: WIDE, audit: AUDIT });
  onFull.tree.history = { full: true, reason: null };
  onFull.report.history = { full: true, reason: null };
  const v = find(onFull.report, c.id);
  skip(v, c);
  rescore(onFull);
  assert.match(errorsOf(onFull), /skip names history, but the checkout holds full history/);
  fail(v, c);
  for (const d of v.disjuncts) Object.assign(d, { found: 'not checked', system: 'history' });
  rescore(onFull);
  assert.match(errorsOf(onFull), /is "not checked", but the checkout holds full history/);
  onFull.tree.history = { full: false, reason: 'shallow checkout' };
  assert.match(errorsOf(onFull), /^history differs from the checkout's /m, 'the report records the history it was assessed on');
  onFull.report.history = { full: false, reason: 'shallow checkout' };
  assertValid(onFull);
  assert.match(renderMarkdown(asFinished(onFull.report, onFull.table), { table: onFull.table }), /Git history:\*\* not full \(shallow checkout\)/);
  const repo = gitRepo({ 'README.md': '# x' });
  try {
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], { cwd: repo });
    assert.deepEqual(gitTree(repo).history, { full: true, reason: null }, 'a real full clone reports full history');
    const shallowCopy = mkdtempSync(join(tmpdir(), 'readiness-shallow-'));
    rmSync(shallowCopy, { recursive: true, force: true });
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${repo}`, shallowCopy]);
    assert.deepEqual(gitTree(shallowCopy).history, { full: false, reason: 'shallow checkout' }, 'a real depth-1 clone is not full');
    rmSync(shallowCopy, { recursive: true, force: true });
    const empty = gitRepo({});
    assert.deepEqual(gitTree(empty).history, { full: false, reason: 'no commit at HEAD' }, 'a repository with no commits is not full');
    rmSync(empty, { recursive: true, force: true });
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    writeFileSync(join(repo, '.git', 'shallow'), `${head}\n`);
    assert.deepEqual(gitTree(repo).history, { full: false, reason: 'shallow checkout' }, 'a repository claiming to be shallow is recorded as such, with the reason');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

scenario('History disjunct not checked without its system', () => {
  const c = crit('history_check', WIDE);
  const ctx = complete({ table: WIDE, audit: AUDIT });
  const v = find(ctx.report, c.id);
  fail(v, c);
  for (const d of v.disjuncts) Object.assign(d, { found: 'not checked', system: 'history' });
  rescore(ctx);
  assertValid(ctx);
  for (const system of ['forge', undefined]) {
    for (const d of v.disjuncts) { d.system = system; if (system === undefined) delete d.system; }
    assert.match(errorsOf(ctx), /left "not checked" must name system history/, String(system));
  }
});

test('the documented flow validates with every application selected', () => {
  // SKILL.md: report.scores = scoreReport(report, TABLE); then validateReport. With
  // every application with code selected, the selection is in byte order of identifier.
  const files = {
    'README.md': '', 'b-web/Dockerfile': '', 'b-web/package.json': '{}', 'b-web/a.ts': '', 'b-web/b.ts': '',
    'z-svc/Dockerfile': '', 'z-svc/go.mod': '', 'z-svc/a.go': '', 'z-svc/b.go': '', 'z-svc/c.go': '',
    'y-svc/Dockerfile': '', 'y-svc/go.mod': '', 'y-svc/a.go': '',
  };
  const ctx = complete({ files });
  const selected = ctx.report.inventory.filter((a) => a.selection !== 'not-selected').map((a) => a.id);
  assert.deepEqual(selected, ['b-web', 'y-svc', 'z-svc']);
  const c = firstWith((x) => x.scope === 'app' && x.skip?.kind === 'does-not-apply');
  for (const appId of selected) skip(find(ctx.report, c.id, appId), c);
  ctx.report.scores = scoreReport(ctx.report, TABLE);
  assertValid(ctx);
});

// ── nothing of the skill it was forked from ─────────────────────────────────

test('no script or reference names the organisation, product or skill this one was forked from', () => {
  const skill = join(HERE, '..', '..', 'skills', 'agent-readiness');
  const scripts = readdirSync(join(skill, 'scripts'), { recursive: true }).map((f) => join('scripts', String(f))).filter((f) => /\.(mjs|js|json|md|css|html)$/.test(f));
  const files = [...scripts, 'references/criteria.json', 'references/report.schema.json', 'references/report-format.md'];
  assert.ok(scripts.length >= 20 && scripts.includes(join('scripts', 'readiness.mjs')) && scripts.includes(join('scripts', 'lib', 'html.mjs')), `fixture: the helper's files are read (${scripts.length})`);
  const found = [];
  for (const file of files) {
    const text = readFileSync(join(skill, file), 'utf8').toLowerCase();
    for (const word of ['agilopshub', 'aoh-agentic-readiness', 'Ops Hub', '@mssfoobar']) if (text.includes(word.toLowerCase())) found.push(`${file}: ${word}`);
  }
  assert.deepEqual(found, []);
});

test('the helper has no publish command, alignment axis, compiled page or page model left', () => {
  const lib = readdirSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'scripts', 'lib'));
  for (const gone of ['publish.mjs', 'alignment.mjs', 'report-model.mjs']) assert.ok(!lib.includes(gone), `scripts/lib/${gone}`);
  assert.ok(!existsSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'scripts', 'report-bundle')), 'scripts/report-bundle');
  assert.deepEqual(readdirSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'scripts')).sort(), ['lib', 'readiness.mjs']);
  assert.deepEqual(lib.filter((f) => !f.endsWith('.mjs')), [], 'only modules: no stylesheet, script bundle or font beside them');
});
