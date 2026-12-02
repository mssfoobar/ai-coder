// The `criteria` command: the bundled table and
// changelog, or ones given by path, as Markdown on stdout, writing no file.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLE } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { scenario } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMAND = join(HERE, '..', '..', 'skills', 'agent-readiness', 'scripts', 'readiness.mjs');
const CHANGELOG = JSON.parse(readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'references', 'criteria-changelog.json'), 'utf8'));

const run = (args, cwd = HERE) => spawnSync(process.execPath, [COMMAND, 'criteria', ...args], { cwd, encoding: 'utf8' });

function scratchDir() {
  const dir = mkdtempSync(join(tmpdir(), 'readiness-criteria-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

scenario('Every field rendered', () => {
  const result = run([]);
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  const missing = [];
  const expect = (what, text) => { if (!out.includes(text)) missing.push(`${what}: ${text.slice(0, 60)}`); };
  for (const c of TABLE.criteria) {
    expect('id', c.id);
    if (c.title) expect(`${c.id} title`, `${c.title} (\`${c.id}\`)`);
    expect(`${c.id} placement`, `- Scope: ${c.scope}; tag: ${c.tag}; group: ${c.group}`);
    for (const d of c.disjuncts) { expect('disjunct id', d.id); expect('disjunct', d.text); }
    for (const o of c.overrides) { expect('override id', o.id); expect('override', o.text); }
    if (c.skip) expect(`${c.id} skip`, c.skip.condition);
    if (c.thenSkip) expect(`${c.id} thenSkip`, c.thenSkip.condition);
    expect(`${c.id} reason`, c.reason);
    expect(`${c.id} source`, c.source);
  }
  for (const o of TABLE.observations) { expect('observation', o.id); expect('observation text', o.text); }
  for (const e of CHANGELOG.entries) {
    expect('changelog version', `${e.version} (${e.date})`);
    for (const line of e.summary.split('\n').filter(Boolean)) expect(`${e.version} summary`, line);
    for (const c of e.criteria) {
      expect(`${e.version} criterion`, `${c.id}\`: ${c.kind}`);
      for (const field of ['reason', 'source', 'agreement', 'note']) if (c[field]) expect(`${e.version} ${c.id} ${field}`, c[field]);
    }
    for (const o of e.observations) expect(`${e.version} observation`, `${o.id}\`: ${o.kind}`);
  }
  assert.deepEqual(missing, []);
  assert.ok(TABLE.criteria.some((c) => c.title), 'control: the bundled table gives its criteria titles');
  assert.ok(out.indexOf('## Criteria') < out.indexOf('## Observations') && out.indexOf('## Observations') < out.indexOf('## Changelog'), 'criteria, observations, then the changelog');
});

scenario('The start-here list is printed first, in order, with its status', () => {
  const out = run([]).stdout;
  const { status, criteria } = TABLE.startHere;
  const at = out.indexOf(`## Start here (${status})`);
  assert.ok(at > 0 && at < out.indexOf('## Criteria'), 'before the criteria');
  const section = out.slice(at, out.indexOf('## Criteria'));
  assert.deepEqual([...section.matchAll(/^\d+\. `([a-z0-9_]+)`$/gm)].map((m) => m[1]), [...criteria]);
});

scenario('Stable output and no files', () => {
  const { dir, done } = scratchDir();
  try {
    const first = run([], dir);
    const second = run([], dir);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout, second.stdout, 'byte-identical output');
    assert.deepEqual(readdirSync(dir), [], 'the working directory is still empty');
  } finally {
    done();
  }
});

scenario('Table given by path', () => {
  const { dir, done } = scratchDir();
  try {
    const one = {
      tableVersion: '9.1',
      criteria: [{
        id: 'only_criterion', scope: 'repo', tag: 'tree', group: 'Testing',
        reason: 'a small reason.', source: 'a small source.',
        disjuncts: [{ id: 'only_criterion.d1', text: 'It holds.', where: 'in-tree', system: null }], overrides: [], skip: null,
      }],
      observations: [],
    };
    const tablePath = join(dir, 'table.json');
    writeFileSync(tablePath, `${JSON.stringify(one, null, 2)}\n`);
    const result = run(['--table', tablePath]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /only_criterion/);
    assert.match(result.stdout, /9\.1/);
    assert.ok(result.stdout.includes('#### `only_criterion`'), 'a criterion with no title is headed by its id');
    assert.ok(!result.stdout.includes('## Start here'), 'a table with no startHere prints no start-here list');

    // A field the renderer does not know is still printed, as JSON.
    writeFileSync(tablePath, `${JSON.stringify({ ...one, criteria: [{ ...one.criteria[0], futureField: ['a', 1] }] }, null, 2)}\n`);
    const extra = run(['--table', tablePath]);
    assert.equal(extra.status, 0, extra.stderr);
    assert.ok(extra.stdout.includes('`futureField`: `["a",1]`'), 'an unknown criterion field is rendered');
    for (const c of TABLE.criteria) assert.ok(!result.stdout.includes(c.id), `${c.id} is not rendered`);

    const malformed = { ...one, criteria: [{ ...one.criteria[0], source: '' }] };
    writeFileSync(tablePath, JSON.stringify(malformed));
    const refused = run(['--table', tablePath]);
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, /criteria table: only_criterion: source must be a non-empty string/);

    const usage = run(['--table']);
    assert.equal(usage.status, 2);
  } finally {
    done();
  }
});

test('each disjunct shows its location and system', () => {
  const out = run([]).stdout;
  assert.ok(out.includes('`flaky_test_detection.d3` (in-tree): '), 'an in-tree disjunct');
  assert.ok(out.includes('`flaky_test_detection.d4` (hosted: forge): '), 'a hosted disjunct names its system');
  assert.match(out, /- Skip \(unreachability, forge\): /, 'a skip names its system');
  // The bundled table has no criterion that needs two hosted systems, or a second skip: a table given by path does.
  const { dir, done } = scratchDir();
  try {
    const both = ['forge', 'tracker'];
    const tablePath = join(dir, 'table.json');
    writeFileSync(tablePath, JSON.stringify({
      tableVersion: '9.2',
      criteria: [{
        id: 'two_systems', scope: 'repo', tag: 'forge', group: 'Testing', reason: 'a reason.', source: 'a source.',
        disjuncts: [{ id: 'two_systems.d1', text: 'It holds on both.', where: 'hosted', system: both }], overrides: [],
        skip: { kind: 'unreachability', system: both, condition: 'Either system is not declared.' },
        thenSkip: { kind: 'does-not-apply', system: null, condition: 'Nothing was merged in the window.' },
      }],
      observations: [],
    }));
    const custom = run(['--table', tablePath]);
    assert.equal(custom.status, 0, custom.stderr);
    assert.ok(custom.stdout.includes('`two_systems.d1` (hosted: forge and tracker): '), 'a hosted disjunct names each of its systems');
    assert.ok(custom.stdout.includes('- Skip (unreachability, forge and tracker): Either system is not declared.'), 'a skip names its systems');
    assert.ok(custom.stdout.includes('- Then skip (does-not-apply): Nothing was merged in the window.'), 'a thenSkip is printed after the skip');
  } finally {
    done();
  }
});

test('changelog entries are printed newest first, whatever their order in the file', () => {
  const { dir, done } = scratchDir();
  try {
    const entry = (version, date) => ({ version, date, summary: `Table ${version}.`, criteria: [], observations: [], reordered: false });
    const changelogPath = join(dir, 'changelog.json');
    writeFileSync(changelogPath, JSON.stringify({ entries: [entry('2.9', '2026-11-01'), entry('2.10', '2026-11-02'), entry('3.0', '2026-11-03')] }));
    const result = run(['--changelog', changelogPath]);
    assert.equal(result.status, 0, result.stderr);
    const at = (v) => result.stdout.indexOf(`### ${v} (`);
    assert.ok(at('2.9') > 0 && at('2.10') > 0 && at('3.0') > 0, 'every entry is printed');
    assert.ok(at('3.0') < at('2.10') && at('2.10') < at('2.9'), 'newest first, comparing versions as numbers');
  } finally {
    done();
  }
});
