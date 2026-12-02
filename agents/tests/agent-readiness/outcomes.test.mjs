// Outcome signals (spec: openspec/changes/archive/2026-10-30-evolve-agentic-readiness-criteria,
// *Outcome signal computation* and *Outcome signals*): three observations,
// computed by the helper from the pull request records the assessor collects,
// kept beside the level and never scored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLE, compareReports, createReport, finishReport, gitTree, renderHtml, renderMarkdown, scoreReport, validateReport } from '../../skills/agent-readiness/scripts/readiness.mjs';
import { SIGNALS, agentAccounts, outcomeSignals } from '../../skills/agent-readiness/scripts/lib/outcomes.mjs';
import { AUDIT, FORGE, REPO_FILES, commit, committedRepo, crit, decode, fail, find, pageOf, pass, scenario, textOf } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BEFORE = '2026-10-14T00:00:00.000Z';
const REPO_URL = 'https://github.com/example/repo';
const ACCOUNTS = { logins: ['agent-bot[bot]'], trailers: ['noreply@anthropic.com'] };
const sha = (n) => n.toString(16).padStart(40, '0');
const CLAUDE = { key: 'Co-Authored-By', value: 'Claude Opus 5.5 <noreply@anthropic.com>' };

/** A record merged `day` days into October 2026, human-authored, its first head commit's checks passing. */
function rec(number, { day = number, title = `feat: change ${number}`, body = '', type = 'feat', login = 'dev', bot = false, commits, checks = ['success'], mergeCommit = sha(number * 1000) } = {}) {
  return {
    number,
    mergedAt: `2026-09-${String(day).padStart(2, '0')}T08:00:00Z`,
    mergeCommit,
    title,
    body,
    type,
    author: { login, bot },
    commits: commits ?? [{ sha: sha(number * 1000 + 1), trailers: [], reverts: [] }],
    checks,
  };
}
const run = (records, opts = {}) => outcomeSignals(records, { before: BEFORE, accounts: ACCOUNTS, repositoryUrl: REPO_URL, ...opts });
const ratio = (s) => (s.status === 'measured' ? `${s.numerator}/${s.denominator}` : s.status);

scenario('Records to signals', () => {
  const B = rec(2, { commits: [{ sha: sha(21), trailers: [CLAUDE], reverts: [] }] });
  const records = [
    rec(1, { login: 'agent-bot[bot]', bot: true }),
    B,
    rec(3, { title: 'Revert "feat: x"', type: null }),
    rec(4, { checks: ['success', 'failure'] }),
    rec(5, { title: 'fix(gis): correct the layer', type: 'fix', body: 'Follows up #2.' }),
  ];
  const out = run(records);
  assert.deepEqual(SIGNALS.map((k) => ratio(out.signals[k])), ['1/2', '1/5', '4/5']);
});

scenario('First commit with no checks', () => {
  const out = run([rec(1, { checks: [] }), rec(2), rec(3, { checks: ['neutral', 'skipped'] })]);
  assert.equal(ratio(out.signals.ci_first_push_pass), '2/2');
  assert.equal(run([rec(1, { checks: [] })]).signals.ci_first_push_pass.status, 'empty');
});

scenario('Other bots are not agents', () => {
  const out = run([
    rec(1, { login: 'dependabot[bot]', bot: true, title: 'chore(deps): bump x', type: 'chore' }),
    rec(2, { login: 'app/agil-ops-hub-deployment', bot: true, title: 'chore: sync release to develop', type: 'chore', commits: [{ sha: sha(21), trailers: [CLAUDE], reverts: [] }, { sha: sha(22), trailers: [CLAUDE], reverts: [] }] }),
  ]);
  assert.equal(out.signals.agent_pr_clean_merge.status, 'empty');
  assert.equal(out.signals.agent_pr_clean_merge.numerator, undefined, 'an empty signal has no rate');
});

scenario('Which trailers mark an agent', () => {
  const withTrailer = (n, t) => rec(n, { commits: [{ sha: sha(n * 10), trailers: [t], reverts: [] }] });
  const out = run([
    withTrailer(1, { key: 'Co-authored-by', value: 'Jane Tan <jane@example.com>' }),
    withTrailer(2, { key: 'co-authored-by', value: 'Claude <NoReply@Anthropic.com>' }),
    withTrailer(3, { key: 'Reviewed-by', value: 'Claude <noreply@anthropic.com>' }),
  ]);
  assert.deepEqual(out.records.filter((r) => out.agentAuthored.includes(r.number)).map((r) => r.number), [2]);
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '1/1');
});

scenario('Release sync carrying a revert commit', () => {
  const other = rec(1, { commits: [{ sha: sha(11), trailers: [CLAUDE], reverts: [] }] });
  const sync = rec(2, { login: 'app/agil-ops-hub-deployment', bot: true, title: 'chore: sync release to develop', type: 'chore', commits: [{ sha: sha(21), trailers: [], reverts: [sha(11)] }] });
  const out = run([other, sync]);
  assert.equal(ratio(out.signals.revert_rate), '0/2', 'the sync is not a revert');
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '1/1', 'the other record gains no follow-up fix');
});

scenario('Revert linked by commit SHA', () => {
  const S = sha(1000);
  const A = rec(1, { login: 'agent-bot[bot]', bot: true, mergeCommit: S });
  const F = rec(2, { title: 'Revert "feat: x"', type: null, body: 'Rolls back the change.', commits: [{ sha: sha(21), trailers: [], reverts: [S] }] });
  const out = run([A, F]);
  assert.equal(ratio(out.signals.revert_rate), '1/2', 'F is a revert');
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '0/1', 'A has a follow-up fix');
});

scenario('Revert of the pull request\'s own commit', () => {
  const r = rec(1, { title: 'feat(gis): add layer', commits: [{ sha: sha(11), trailers: [], reverts: [] }, { sha: sha(12), trailers: [], reverts: [sha(11)] }] });
  const A = rec(2, { login: 'agent-bot[bot]', bot: true, commits: [{ sha: sha(11).replace(/^0/, '1'), trailers: [], reverts: [] }] });
  const out = run([r, rec(3)]);
  assert.equal(ratio(out.signals.revert_rate), '0/2', 'the record is not a revert, and counts in the denominator only');
  assert.equal(ratio(run([A, r]).signals.agent_pr_clean_merge), '1/1', 'it reverts no record');
});

scenario('What names a pull request', () => {
  const agent = (n) => rec(n, { day: 1, login: 'agent-bot[bot]', bot: true });
  const fix = (n, body) => rec(n, { day: 20 + (n % 7), title: 'fix: follow-up', type: 'fix', body });
  const named = (body) => run([agent(12), fix(99, body)]).signals.agent_pr_clean_merge.numerator;
  assert.equal(named('follows up #12'), 0, '"#12" names 12');
  assert.equal(named('see #123'), 1, '"#123" does not name 12');
  assert.equal(named('PR 12'), 1, '"PR 12" does not name 12');
  assert.equal(named(`see ${REPO_URL}/pull/12 for context`), 0, 'the repository\'s pull request URL names 12');
  assert.equal(named(`see ${REPO_URL}/pull/123`), 1, 'its URL for 123 does not');
  assert.equal(named('see https://github.com/other/repo/pull/12'), 1, 'another repository\'s URL does not');
});

test('a later record that names an agent record is a follow-up only when it is a fix or a revert', () => {
  const A = rec(1, { login: 'agent-bot[bot]', bot: true });
  const feat = rec(2, { title: 'feat(gis): extend the layer', type: 'feat', body: 'Builds on #1.' });
  assert.equal(ratio(run([A, feat]).signals.agent_pr_clean_merge), '1/1', 'a feat naming #1 is no follow-up');
  assert.equal(ratio(run([A, feat]).signals.revert_rate), '0/2', 'naming #1 does not make it a revert');
  const fix = rec(2, { title: 'fix(gis): repair the layer', type: 'fix', body: 'Repairs #1.' });
  assert.equal(ratio(run([A, fix]).signals.agent_pr_clean_merge), '0/1');
});

test('an earlier fix that names a later agent record is no follow-up', () => {
  const fix = rec(5, { day: 1, title: 'fix: prepare', type: 'fix', body: 'Unblocks #7.' });
  const A = rec(7, { day: 2, login: 'agent-bot[bot]', bot: true });
  assert.equal(ratio(run([fix, A]).signals.agent_pr_clean_merge), '1/1');
});

test('a revert stating one of the other record\'s commit SHAs, not its merge SHA, reverts it', () => {
  const A = rec(1, { login: 'agent-bot[bot]', bot: true, mergeCommit: 'a'.repeat(40), commits: [{ sha: 'b'.repeat(40), trailers: [], reverts: [] }] });
  const F = rec(2, { title: 'chore: roll back', type: 'chore', commits: [{ sha: 'c'.repeat(40), trailers: [], reverts: ['b'.repeat(40)] }] });
  const out = run([A, F]);
  assert.equal(ratio(out.signals.revert_rate), '1/2');
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '0/1');
});

test('an abbreviated SHA in a revert names the commit it starts', () => {
  const A = rec(1, { login: 'agent-bot[bot]', bot: true, mergeCommit: `abcdef1${'0'.repeat(33)}` });
  const F = rec(2, { title: 'chore: roll back', type: 'chore', commits: [{ sha: 'c'.repeat(40), trailers: [], reverts: ['abcdef1'] }] });
  assert.equal(ratio(run([A, F]).signals.agent_pr_clean_merge), '0/1');
});

test('the commits of a bot on the accounts list are read for reverts', () => {
  const A = rec(1, { login: 'dev', commits: [{ sha: 'b'.repeat(40), trailers: [CLAUDE], reverts: [] }] });
  const F = rec(2, { login: 'agent-bot[bot]', bot: true, title: 'chore: roll back', type: 'chore', commits: [{ sha: 'c'.repeat(40), trailers: [], reverts: ['b'.repeat(40)] }] });
  const out = run([A, F]);
  assert.equal(ratio(out.signals.revert_rate), '1/2', 'the listed bot\'s revert commit makes its record a revert');
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '1/2', 'and A has a follow-up');
});

test('"#12" glued to a word or an entity does not name 12', () => {
  const named = (body) => run([rec(12, { day: 1, login: 'agent-bot[bot]', bot: true }), rec(99, { day: 20, title: 'fix: follow-up', type: 'fix', body })]).signals.agent_pr_clean_merge.numerator;
  for (const body of ['x#12', '&#12;', '_#12', '##12', '7#12']) assert.equal(named(body), 1, `${body} does not name 12`);
  for (const body of ['(#12)', 'see #12.', '#12']) assert.equal(named(body), 0, `${body} names 12`);
});

scenario('Window bounded by the revision', () => {
  // 60 records before the date, 3 after it: only the 50 most recent before it count.
  const records = Array.from({ length: 63 }, (_, i) => ({ ...rec(i + 1), mergedAt: new Date(Date.parse('2026-08-01T00:00:00Z') + i * 86400000).toISOString() }));
  const before = records[60].mergedAt;
  const out = run(records, { before });
  assert.equal(out.records.length, 50);
  assert.deepEqual([out.window.first, out.window.last, out.window.count, out.window.size, out.window.before], [11, 60, 50, 50, before]);
  assert.equal(out.signals.revert_rate.denominator, 50);
  assert.equal(run(records.slice(0, 3), { before }).window.first, 1, 'fewer than 50 before the date: all of them');
});

scenario('Follow-up after the window', () => {
  const A = rec(1, { login: 'agent-bot[bot]', bot: true });
  const late = { ...rec(2, { title: 'fix: repair', type: 'fix', body: 'fixes #1' }), mergedAt: '2026-10-20T08:00:00Z' };
  const out = run([A, late]);
  assert.deepEqual(out.records.map((r) => r.number), [1], 'the follow-up after the date is dropped');
  assert.equal(ratio(out.signals.agent_pr_clean_merge), '1/1');
});

test('the 50/20/17/2/41 case displays one decimal', () => {
  const records = Array.from({ length: 50 }, (_, i) => rec(i + 1, {
    day: 1 + (i % 28),
    login: i < 20 ? 'agent-bot[bot]' : 'dev',
    bot: i < 20,
    checks: i < 41 ? ['success'] : ['failure'],
  }));
  records.sort((a, b) => a.number - b.number);
  // Three agent records get a follow-up: two reverts naming them and one fix naming another.
  for (const [n, target, kind] of [[48, 1, 'revert'], [49, 2, 'revert'], [50, 3, 'fix']]) {
    Object.assign(records[n - 1], { mergedAt: '2026-09-30T08:00:00Z', title: kind === 'revert' ? `Revert "feat: change ${target}"` : 'fix: repair', type: kind === 'fix' ? 'fix' : null, body: `#${target}` });
  }
  const out = run(records);
  assert.deepEqual(SIGNALS.map((k) => ratio(out.signals[k])), ['17/20', '2/50', '41/50']);
  assert.deepEqual(SIGNALS.map((k) => out.signals[k].display), ['85.0%', '4.0%', '82.0%']);
});

test('given the same records, two runs compute the same signals, in any input order', () => {
  const records = [rec(3, { title: 'Revert "x"' }), rec(1, { login: 'agent-bot[bot]', bot: true }), rec(2, { type: 'fix', body: '#1' })];
  assert.deepEqual(run(records), run([...records].reverse()));
});

test('the coding-agent accounts file holds the two lists, each entry with its source', () => {
  const file = JSON.parse(readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'references', 'coding-agent-accounts.json'), 'utf8'));
  for (const [list, key] of [['accounts', 'login'], ['trailers', 'email']]) {
    assert.ok(Array.isArray(file[list]), `${list} is a list`);
    for (const e of file[list]) {
      assert.equal(typeof e[key], 'string', `${list} entry has a ${key}`);
      assert.ok(typeof e.source === 'string' && e.source.trim(), `${list} entry ${e[key]} notes its source`);
    }
  }
  assert.ok(file.trailers.some((t) => t.email === 'noreply@anthropic.com'));
  assert.deepEqual(agentAccounts().trailers, file.trailers.map((t) => t.email.toLowerCase()));
});

// ── the report block (task 5.2) ─────────────────────────────────────────────

/** A valid draft of a real checkout: every entry FAIL, the forge declared or not. */
function draftOf(repo, { forge = true } = {}) {
  const tree = gitTree(repo);
  const report = createReport({ table: TABLE, tree, audit: { ...AUDIT, hosted: forge ? FORGE : [] } });
  const declared = new Set(forge ? ['forge'] : []);
  for (const v of report.verdicts) fail(v, crit(v.criterion), declared);
  for (const o of report.observations) o.evidence = ['looked'];
  report.scores = scoreReport(report, TABLE);
  return { report, tree };
}

function setup(t) {
  const repo = committedRepo(REPO_FILES);
  const out = mkdtempSync(join(tmpdir(), 'readiness-outcomes-'));
  t.after(() => { rmSync(repo, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });
  return { repo, out };
}

function finish(ctx, { forge = true, edit = () => {}, iso = '2026-10-15T08:00:00.000Z' } = {}) {
  const { report, tree } = draftOf(ctx.repo, { forge });
  edit(report, tree);
  const result = finishReport({ draft: report, table: TABLE, tree, outDir: ctx.out, repoRoot: ctx.repo, now: () => new Date(iso) });
  if (!result.ok) return result;
  return { ...result, json: JSON.parse(readFileSync(result.paths.json, 'utf8')), md: decode(readFileSync(result.paths.md, 'utf8')), html: readFileSync(result.paths.html, 'utf8') };
}

/** `n` records merged on consecutive hours before the checkout's committer date, oldest first. */
function recordsBefore(tree, n, shape = () => ({})) {
  const end = Date.parse(tree.committedAt);
  return Array.from({ length: n }, (_, i) => ({ ...rec(i + 1, shape(i)), mergedAt: new Date(end - (n - i) * 3600000).toISOString().replace(/\.000Z$/, 'Z') }));
}

/** The 50/20/17/2/41 window: 20 agent-authored (on the trailer list), 3 of them followed up. */
function measuredRecords(tree) {
  const records = recordsBefore(tree, 50, (i) => ({
    commits: [{ sha: sha(5000 + i), trailers: i < 20 ? [CLAUDE] : [], reverts: [] }],
    checks: i < 41 ? ['success'] : ['failure'],
  }));
  for (const [n, target, kind] of [[48, 1, 'revert'], [49, 2, 'revert'], [50, 3, 'fix']]) {
    Object.assign(records[n - 1], { title: kind === 'revert' ? `Revert "feat: change ${target}"` : 'fix: repair', type: kind === 'fix' ? 'fix' : null, body: `#${target}` });
  }
  return records;
}

const outcomesSection = (md) => { const s = md.slice(md.indexOf('## Outcome signals')); return s.slice(0, s.indexOf('\n## ', 3) < 0 ? undefined : s.indexOf('\n## ', 3)); };
const htmlOutcomes = (html) => { const at = html.indexOf('<h2 id="outcomes">'); return textOf(html.slice(at, html.indexOf('<h2 ', at + 1))); };

scenario('No forge declared', (t) => {
  const ctx = setup(t);
  const { report } = draftOf(ctx.repo, { forge: false });
  for (const k of SIGNALS) assert.deepEqual(report.outcomes.signals[k], { status: 'not-checked', system: 'forge', reason: 'no forge was declared' }, `the draft's ${k}`);
  const r = finish(ctx, { forge: false });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  for (const k of SIGNALS) assert.deepEqual(r.json.outcomes.signals[k], { status: 'not-checked', system: 'forge', reason: 'no forge was declared' }, k);
  assert.equal(r.json.outcomes.records, null);
  const refused = finish(ctx, { forge: false, edit: (d, tree) => { d.outcomes.records = recordsBefore(tree, 2); } });
  assert.equal(refused.ok, false);
  assert.match(refused.errors.join('\n'), /outcomes\.records: no forge was declared/);
});

scenario('Measured signals', (t) => {
  const ctx = setup(t);
  let records;
  const r = finish(ctx, { edit: (d, tree) => { records = measuredRecords(tree); d.outcomes.records = records; } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const s = r.json.outcomes.signals;
  assert.deepEqual(SIGNALS.map((k) => ratio(s[k])), ['17/20', '2/50', '41/50']);
  assert.deepEqual(SIGNALS.map((k) => s[k].display), ['85.0%', '4.0%', '82.0%']);
  assert.deepEqual(r.json.outcomes.records, records, 'the finished report keeps the records');
  assert.deepEqual([r.json.outcomes.window.first, r.json.outcomes.window.last, r.json.outcomes.window.count], [1, 50, 50]);
  const again = outcomeSignals(r.json.outcomes.records, { before: r.json.outcomes.window.before, repositoryUrl: FORGE[0].instance });
  assert.deepEqual(again.signals, s, 'a reader recomputes the same signals from the kept records');
});

scenario('No agent-authored pull request in the window', (t) => {
  const ctx = setup(t);
  const r = finish(ctx, { edit: (d, tree) => { d.outcomes.records = recordsBefore(tree, 4); } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.json.outcomes.signals.agent_pr_clean_merge, { status: 'empty' });
  assert.deepEqual([ratio(r.json.outcomes.signals.revert_rate), ratio(r.json.outcomes.signals.ci_first_push_pass)], ['0/4', '4/4']);
  for (const [name, text] of [['markdown', outcomesSection(r.md)], ['html', htmlOutcomes(r.html)]]) assert.match(text, /empty: no agent-authored pull request in the window/, name);
});

scenario('Counts stated by the assessor', (t) => {
  const ctx = setup(t);
  const r = finish(ctx, { edit: (d, tree) => {
    d.outcomes.records = measuredRecords(tree);
    d.outcomes.signals.revert_rate = { status: 'measured', numerator: 0, denominator: 50, display: '0.0%' };
    d.outcomes.signals.agent_pr_clean_merge = { status: 'measured', numerator: 20, denominator: 20, display: '100.0%' };
    d.outcomes.window = { before: '2030-01-01T00:00:00Z', size: 50, count: 99, first: 1, last: 99 };
  } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(SIGNALS.map((k) => ratio(r.json.outcomes.signals[k])), ['17/20', '2/50', '41/50']);
  assert.equal(r.json.outcomes.window.count, 50);
});

scenario('Never scored', (t) => {
  const ctx = setup(t);
  const plain = finish(ctx, { iso: '2026-10-15T08:00:00.000Z' });
  commit(ctx.repo, { 'CHANGELOG.md': 'x\n' }, 'change');
  const measured = finish(ctx, { iso: '2026-10-15T09:00:00.000Z', edit: (d, tree) => { d.outcomes.records = measuredRecords(tree); } });
  assert.equal(measured.ok, true, JSON.stringify(measured.errors));
  assert.notDeepEqual(measured.json.outcomes, plain.json.outcomes, 'fixture: the outcome signals differ');
  assert.deepEqual(measured.json.scores, plain.json.scores);
  assert.equal(compareReports(plain.json, measured.json).equivalent, true);
  assert.equal(measured.json.earlierReports[0].comparable, true);
  assert.deepEqual(measured.json.changes, [], 'no change lists a signal');
});

scenario('Shown beside the level', (t) => {
  const ctx = setup(t);
  // No agent-authored record: the measured window with every trailer removed.
  const r = finish(ctx, { edit: (d, tree) => { d.outcomes.records = measuredRecords(tree); for (const x of d.outcomes.records) x.commits[0].trailers = []; } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const md = outcomesSection(r.md);
  const html = htmlOutcomes(r.html);
  for (const [name, text] of [['markdown', md], ['html', html]]) {
    assert.match(text, /Outcome signals \(not scored\)/, `${name}: a heading saying they are not scored`);
    assert.match(text, /4\.0% \(2 of 50\)/, `${name}: the revert rate`);
    assert.match(text, /empty: no agent-authored pull request in the window/, `${name}: the empty signal stated as such`);
    assert.match(text, /#1 to #50/, `${name}: the window's first and last pull request`);
  }
  // After the level and apart from it: under the scores in the Markdown, in a section of their own after the score in the HTML.
  assert.ok(r.md.indexOf('**Readiness:**') > 0 && r.md.indexOf('## Outcome signals') > r.md.indexOf('**Readiness:**') && r.md.indexOf('## Outcome signals') < r.md.indexOf('## Application coverage'));
  const page = pageOf(r.html);
  assert.ok(page.indexOf('<h2 id="score">') > 0 && page.indexOf('<h2 id="outcomes">') > page.indexOf('<h2 id="score">'), 'the HTML shows them after the score');
  const scoreText = textOf(page.slice(page.indexOf('<h2 id="score">'), page.indexOf('<h2 ', page.indexOf('<h2 id="score">') + 1)));
  assert.equal(/revert|pull request/i.test(scoreText), false, 'and the score section states no signal');
  const off = finish(ctx, { forge: false, iso: '2026-10-15T10:00:00.000Z' });
  for (const [name, text] of [['markdown', outcomesSection(off.md)], ['html', htmlOutcomes(off.html)]]) assert.match(text, /not checked \(forge: no forge was declared\)/, `${name}: a not-checked signal's system`);
});

scenario('Missing signal', (t) => {
  const ctx = setup(t);
  const omitted = finish(ctx, { edit: (d) => { delete d.outcomes.signals.revert_rate; } });
  assert.equal(omitted.ok, false);
  assert.match(omitted.errors.join('\n'), /outcomes\.signals must hold exactly agent_pr_clean_merge, revert_rate and ci_first_push_pass/);
  const added = finish(ctx, { edit: (d) => { d.outcomes.signals.lead_time = { status: 'empty' }; } });
  assert.equal(added.ok, false);
  const ok = finish(ctx);
  const tree = gitTree(ctx.repo);
  for (const edit of [(o) => { delete o.signals.ci_first_push_pass; }, (o) => { o.signals.lead_time = { status: 'empty' }; }, (o) => { delete o.signals; }]) {
    const report = structuredClone(ok.json);
    edit(report.outcomes);
    assert.match(validateReport(report, { table: TABLE, tree }).errors.join('\n'), /outcomes\.signals must hold exactly/);
  }
  const none = structuredClone(ok.json);
  delete none.outcomes;
  assert.match(validateReport(none, { table: TABLE, tree }).errors.join('\n'), /outcomes must record the outcome signals/);
});

test('a malformed pull request record is refused, naming the field and never the value', (t) => {
  const ctx = setup(t);
  const secret = `ghp_${'C'.repeat(36)}`;
  const r = finish(ctx, { edit: (d, tree) => {
    d.outcomes.records = recordsBefore(tree, 3);
    d.outcomes.records[0].number = secret;
    d.outcomes.records[1].author = { login: secret };
    d.outcomes.records[2].commits = [{ sha: secret, trailers: [{ key: 1 }], reverts: 'x' }];
  } });
  assert.equal(r.ok, false);
  const text = r.errors.join('\n');
  for (const field of ['outcomes.records[0].number', 'outcomes.records[1].author', 'outcomes.records[2].commits[0].sha', 'outcomes.records[2].commits[0].trailers[0]', 'outcomes.records[2].commits[0].reverts']) assert.ok(text.includes(field), `names ${field}`);
  assert.ok(!text.includes('CCCC'), 'never quotes the value');
});

test('a record repeated by number is refused', (t) => {
  const ctx = setup(t);
  const r = finish(ctx, { edit: (d, tree) => { d.outcomes.records = recordsBefore(tree, 2); d.outcomes.records[1].number = 1; } });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /outcomes\.records\[1\] repeats a pull request number/);
});

test('records not collected from a declared forge read not checked, with the assessor\'s reason redacted', (t) => {
  const ctx = setup(t);
  const r = finish(ctx, { edit: (d) => { d.outcomes.reason = `gh was not authenticated in ${ctx.repo} token=abc123`; } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const s = r.json.outcomes.signals.revert_rate;
  assert.equal(s.status, 'not-checked');
  assert.equal(s.system, 'forge');
  assert.ok(!s.reason.includes(ctx.repo) && !s.reason.includes('abc123'), 'redacted');
  const plain = finish(ctx, { iso: '2026-10-15T09:00:00.000Z' });
  assert.equal(plain.json.outcomes.signals.revert_rate.reason, 'the pull request records were not collected');
});

test('collected records on a checkout with no committer date read not checked, with no window and no records', (t) => {
  // Without a committer date the window has no bound, so no signal reads empty over it.
  const ctx = setup(t);
  const r = finish(ctx, { edit: (d, tree) => { d.outcomes.records = measuredRecords(tree); tree.committedAt = null; } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  for (const k of SIGNALS) assert.deepEqual(r.json.outcomes.signals[k], { status: 'not-checked', system: 'history', reason: 'the assessed revision has no committer date to bound the window' }, k);
  assert.equal(r.json.outcomes.window, null);
  assert.equal(r.json.outcomes.records, null);
});

test('text in kept records is redacted in every written file, and no local path reaches one', (t) => {
  const ctx = setup(t);
  const secret = `ghp_${'D'.repeat(36)}`;
  const r = finish(ctx, { edit: (d, tree) => { d.outcomes.records = recordsBefore(tree, 2); d.outcomes.records[0].body = `see ${ctx.repo}/x and ${secret}`; d.outcomes.records[1].title = `feat: ${secret}`;
    // A credential written as a commit trailer: the name and the value sit in
    // separate fields, and the value has no known secret shape.
    d.outcomes.records[0].commits[0].trailers.push({ key: 'Api-Key', value: 'abcdefgh123' }, { key: 'token', value: 'zyxwvut987' }); } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  for (const file of Object.values(r.paths)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes(secret) && !text.includes(ctx.repo), file);
    assert.ok(!text.includes('abcdefgh123') && !text.includes('zyxwvut987'), `a credential-named trailer's value: ${file}`);
  }
});

test('SKILL.md collects the window as of the assessed revision, past gh\'s default of 30', () => {
  // gh pr list returns the 30 newest merges as of today unless told otherwise; the
  // helper then drops every record later than the revision, so the window would read short or empty.
  const skill = readFileSync(join(HERE, '..', '..', 'skills', 'agent-readiness', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  const cmd = /`gh pr list [^`]*`/.exec(skill)?.[0] ?? '';
  assert.match(cmd, /--search "merged:<=<committer date>"/, cmd);
  const limit = Number(/--limit (\d+)/.exec(cmd)?.[1]);
  assert.ok(limit >= 50, `--limit covers the 50-record window: ${cmd}`);
});
