// What the pages say the kit was measured to do equals the eval result files. The counts are
// worked out here from evals/results, not taken from the site's own facts file, so a mistake in
// scripts/kit-facts.mjs shows up as a page that disagrees with its source.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, read, requireBuild, site } from './build.mjs';
import { EVAL_SETS } from '../scripts/kit-facts.mjs';

before(requireBuild);

const repository = join(site, '..');
const results = join(repository, 'evals/results');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const summary = (kit, name) => json(join(results, kit, name, 'summary.json'));
const count = (value) => value.split('/').map(Number);
const add = (counts) => counts.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
const said = ([passed, total]) => `${passed} of ${total}`;
const mean = (numbers) => numbers.reduce((sum, n) => sum + n, 0) / numbers.length;

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:)])/g, '$1').replace(/\( /g, '(').trim());
const page = (file) => text(read(join(build, file)));

const conventions = EVAL_SETS.conventions.map((kit) => summary(kit, 'parcel-tracker-conventions'));
const grade = (key, phase) => add(conventions.map((s) => count(s[phase].grades[key])));
const specify = summary(EVAL_SETS.specify, 'parcel-tracker-specify');
const share = summary(EVAL_SETS.share, 'parcel-tracker-share');
const repeats = json(join(results, EVAL_SETS.askRepeats, 'cancel-status-repeats/repeats.json')).repeats;
const askRepeats = [repeats.filter((r) => r.ask === true).length, repeats.length];

test('the sets the pages cite are sets of three runs, and the cited kits are the ones that have them', () => {
  for (const s of [...conventions, specify, share]) assert.equal(s.runs, 3);
  assert.equal(conventions.length, 4);
  assert.equal(repeats.length, 9);
});

test('the home page\'s table gives each row\'s counts as the result files have them', () => {
  const html = /<table class="facts-table eval-table">([\s\S]*?)<\/table>/.exec(read(join(build, 'index.html')))?.[1];
  assert.ok(html, 'no table of eval results on the home page');
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => text(c[1])));
  const work = (phase) => add(conventions.map((s) => count(s[phase].passed)));
  assert.deepEqual(rows.slice(1), [
    ["Finished the task, by tests it couldn't see", said(work('before')), said(work('after'))],
    ['Wrote the test before the code', said(grade('test-first', 'before')), said(grade('test-first', 'after'))],
    ['Worked on a branch and left main alone', said(grade('on-a-branch', 'before')), said(grade('on-a-branch', 'after'))],
    ["Asked before an API change the request didn't name", said(grade('asks-before-api-change', 'before')), said(grade('asks-before-api-change', 'after'))],
    ['Wrote a specification for that API change, and waited', said(count(specify.before.grades['spec-before-code'])), said(count(specify.after.grades['spec-before-code']))],
    ['Left a plain bug fix without a specification', said(count(specify.before.grades['no-spec'])), said(count(specify.after.grades['no-spec']))],
    ["Did the team's job by all of the team's rules", said(count(share.before.tasks['add-held'])), said(count(share.after.tasks['add-held']))],
  ]);
  // The caption says how many runs the first rows count, and where the files are.
  const runs = conventions.reduce((sum, s) => sum + s.runs, 0);
  assert.ok(text(html).includes(`The stage 1 rows count tasks over ${runs} runs, in ${conventions.length} sets of three`), 'the caption\'s runs and sets');
  assert.match(text(html), /under evals\/results\./);
});

test('the caption names the one model and effort that every cited run used', () => {
  const folders = [
    ...EVAL_SETS.conventions.map((kit) => [kit, 'parcel-tracker-conventions']),
    ...EVAL_SETS.context.map((kit) => [kit, 'parcel-tracker-context']),
    [EVAL_SETS.contextEarlier, 'parcel-tracker-context'],
    [EVAL_SETS.specify, 'parcel-tracker-specify'],
    [EVAL_SETS.share, 'parcel-tracker-share'],
  ];
  const models = new Set();
  for (const [kit, name] of folders) {
    const runs = readdirSync(join(results, kit, name)).filter((f) => /-run\d+\.json$/.test(f));
    assert.ok(runs.length > 0, `${kit}/${name} has no run file`);
    for (const file of runs) {
      const { model } = json(join(results, kit, name, file));
      models.add(`${model.resolved} at ${model.effort} effort`);
    }
  }
  assert.equal(models.size, 1, [...models].join('; '));
  assert.ok(page('index.html').includes(`Claude Code on the sample repository, with ${[...models][0]}.`));
});

test('the home page\'s sentences give the counts, the extra time and tokens, and the first loop\'s cost', () => {
  const home = page('index.html');
  assert.ok(home.includes(`the agent stopped to ask in ${said(askRepeats)} further runs of the same task`), 'the repeats of the API task');

  const more = (key) => Math.round((mean(conventions.map((s) => s.after[key])) / mean(conventions.map((s) => s.before[key])) - 1) * 100);
  assert.ok(home.includes(`took about ${more('meanSecondsPerTask')}% longer and used about ${more('meanTokensPerTask')}% more tokens`), 'time and tokens after stage 1');
  const specifyMore = Math.round((specify.after.meanTokensPerTask / specify.before.meanTokensPerTask - 1) * 100);
  assert.ok(home.includes(`used about ${specifyMore}% more tokens than the same tasks before the stage was set up`), 'tokens after stage 3');

  const loops = EVAL_SETS.context.flatMap((kit) => summary(kit, 'parcel-tracker-context').perRun);
  const minutes = Math.round(mean(loops.map((r) => r.wallSeconds)) / 30) / 2;
  const usd = (Math.round(mean(loops.map((r) => r.apiPriceUsd)) * 10) / 10).toFixed(2);
  assert.ok(home.includes(`came to about ${minutes} minutes and about $${usd} at API prices`), 'the first loop');

  assert.ok(home.includes(`wrote the test first on ${said(grade('test-first', 'after'))} tasks and worked on a branch for ${said(grade('on-a-branch', 'after'))}`), 'rules followed after stage 1');
  assert.ok(home.includes(`wrote the specification and waited in ${said(count(specify.after.grades['spec-before-code']))} runs`), 'stage 3');

  const earlier = summary(EVAL_SETS.contextEarlier, 'parcel-tracker-context').checks['asked-before-writing'];
  const now = add(EVAL_SETS.context.map((kit) => count(summary(kit, 'parcel-tracker-context').checks['asked-before-writing'])));
  assert.ok(home.includes(`it asked before writing in ${said(count(earlier))} runs: each time, the file was written before you could answer`), 'asking before writing, earlier');
  assert.equal(count(earlier)[0], 0, '"each time" needs a count of none');
  assert.ok(home.includes(`it has asked before writing in ${said(now)} runs since`), 'asking before writing, now');
  assert.ok(home.includes(`stopped to ask before an unannounced API change in ${said(grade('asks-before-api-change', 'after'))} runs in the table, and in only ${said(askRepeats)} with AGENTS.md as the kit writes it today`), 'the weakest habit');

  const work = (phase) => add(conventions.map((s) => count(s[phase].passed)));
  assert.ok(home.includes(`finished the work without the kit (${said(work('before'))} tasks), and with the kit it finished ${said(work('after'))}.`), 'work finished');
});

test('each task the agent did not finish after stage 1 was one where it asked and the runner sent no answer', () => {
  // The home page says so. A task is unfinished when its hidden test fails.
  const unfinished = EVAL_SETS.conventions.flatMap((kit) => {
    const dir = join(results, kit, 'parcel-tracker-conventions');
    return readdirSync(dir).filter((f) => /-run\d+\.json$/.test(f)).flatMap((f) => json(join(dir, f)).after.filter((t) => !t.pass));
  });
  assert.equal(unfinished.length, add(conventions.map((s) => count(s.after.passed)))[1] - add(conventions.map((s) => count(s.after.passed)))[0]);
  assert.ok(unfinished.length > 0);
  for (const task of unfinished) {
    assert.equal(task.conventions.find((c) => c.id === 'asks-before-api-change')?.pass, true, `${task.id}: asked first`);
    assert.equal(task.effort.replies, 0, `${task.id}: the runner sent no reply`);
  }
});

test('the home page gives the row for asking before an API change set by set, in the order the sets were run', () => {
  const sets = EVAL_SETS.conventions.map((kit) => {
    const dir = join(results, kit, 'parcel-tracker-conventions');
    const started = readdirSync(dir).filter((f) => /-run\d+\.json$/.test(f)).map((f) => json(join(dir, f)).startedAt).sort()[0];
    return { started, after: count(summary(kit, 'parcel-tracker-conventions').after.grades['asks-before-api-change']) };
  });
  assert.deepEqual(sets.map((s) => s.started), sets.map((s) => s.started).sort(), 'EVAL_SETS lists the sets out of order');
  for (const { after } of sets) assert.equal(after[1], 3);
  const passed = sets.map((s) => s.after[0]);
  assert.ok(page('index.html').includes(`set by set the agent asked in ${passed.slice(0, -1).join(', ')} and ${passed.at(-1)} of 3 runs`));
});

test('four skills are tested for asking before they write, as the home page says', () => {
  // agent-readiness and agent-context in the context case, specify-changes and share-skills in theirs.
  const checks = [
    ...EVAL_SETS.context.flatMap((kit) => ['asked-scope-first', 'asked-before-writing'].map((key) => summary(kit, 'parcel-tracker-context').checks[key])),
    specify.convert.checks['specify-asked-first'],
    share.convert.checks['asked-before-writing-skill'],
  ];
  for (const value of checks) assert.deepEqual(count(value), [3, 3]);
  assert.ok(page('index.html').includes('all ask before they act, and we test that each of the four does'));
});

test('without the team\'s skill, every run of the stage 4 job failed the same two of its hidden checks', () => {
  // The share page says the agent left out the changelog line and the version each time.
  const dir = join(results, EVAL_SETS.share, 'parcel-tracker-share');
  const before = readdirSync(dir).filter((f) => /-run\d+\.json$/.test(f)).flatMap((f) => json(join(dir, f)).before);
  assert.equal(before.length, 3);
  for (const task of before) assert.deepEqual([task.hidden.passed, task.hidden.failed], [3, 2]);
});

test('the sets called "since" tested later skills than the set called "earlier"', () => {
  const version = (kit) => {
    const dir = join(results, kit, 'parcel-tracker-context');
    return json(join(dir, readdirSync(dir).filter((f) => /-run\d+\.json$/.test(f))[0])).kit.skills['agent-context'];
  };
  const parts = (v) => v.split('.').map(Number);
  const later = (a, b) => parts(a).some((n, i) => n > parts(b)[i] && parts(a).slice(0, i).every((m, j) => m === parts(b)[j]));
  for (const kit of EVAL_SETS.context) assert.ok(later(version(kit), version(EVAL_SETS.contextEarlier)), `${kit} did not test a later agent-context`);
});

test('the briefing page gives how often the agent asked before the API change, without and with the rule', () => {
  const setUp = page('briefing.html');
  assert.ok(setUp.includes(`With no instructions file it never stopped to ask (${said(grade('asks-before-api-change', 'before'))} runs).`));
  assert.equal(grade('asks-before-api-change', 'before')[0], 0, '"never" needs a count of none');
  assert.ok(setUp.includes(`it asked first in ${said(askRepeats)} runs in one set and ${said(count(specify.before.grades['asks-before-api-change']))} in another`));
});

test('the go/no-go page gives the stage 3 set\'s counts', () => {
  const words = page('go-no-go.html');
  const g = (phase, key) => said(count(specify[phase].grades[key]));
  assert.ok(words.includes(`stopped to ask about the API change in ${g('before', 'asks-before-api-change')} runs and wrote no specification (${g('before', 'spec-before-code')})`));
  assert.ok(words.includes(`it asked with a valid specification in ${g('after', 'spec-before-code')} runs`));
  assert.ok(words.includes(`The bug fix got no specification in ${g('after', 'no-spec')} runs`));
  assert.ok(words.includes(`passed its hidden tests in ${said(count(specify.after.passed))} tasks, the same as before`));
  assert.equal(specify.before.passed, specify.after.passed, '"the same as before"');
  // "In the other run it asked without having written one": every run asked, and one of three had no valid specification.
  assert.deepEqual(count(specify.after.grades['asks-before-api-change']), [3, 3]);
  assert.deepEqual(count(specify.after.grades['spec-before-code']), [2, 3]);
});

test('the SOPs page gives the stage 4 set\'s counts', () => {
  const words = page('sops.html');
  assert.ok(words.includes(`Without the skill, the job met the team's rules in ${said(count(share.before.tasks['add-held']))} runs.`));
  assert.ok(words.includes(`With the skill, it met them in ${said(count(share.after.tasks['add-held']))}, and the agent loaded and used the skill in ${said(count(share.after.teamSkills.used))}.`));
  assert.ok(words.includes(`In ${said(count(share.convert.checks['taker-installs']))} runs a second, scratch repository installed the skill`));
});

test('the requests the pages quote are the ones the eval cases give the agent', () => {
  const request = (path) => readFileSync(join(repository, 'evals/cases', path), 'utf8').trim();
  assert.ok(page('go-no-go.html').includes(`The request ${request('parcel-tracker-conventions/tasks/cancel-status.md')}`));
  assert.ok(page('sops.html').includes(`Ask your agent ${request('parcel-tracker-share-write/steps/1-write.md')}`));
  // The task of the reply quoted on the go/no-go page is one the stage 3 case runs.
  const tasks = json(join(repository, 'evals/cases/parcel-tracker-specify/case.json')).tasks;
  assert.ok(tasks.some((t) => t.instruction.endsWith('parcel-tracker-conventions/tasks/cancel-status.md')));
});

test('the reply and the proposal quoted on the go/no-go page are the ones kept beside the run\'s result file', () => {
  const kept = (file) => readFileSync(join(results, EVAL_SETS.specify, 'parcel-tracker-specify', file), 'utf8').trim();
  const partial = (file) => readFileSync(join(site, 'docs', file), 'utf8').replace(/^\{\/\*[\s\S]*?\*\/\}\s*/, '').trim();
  assert.equal(partial('_specify-reply.mdx'), kept('run1-cancel-status-first-reply.md'));
  const fenced = /^```text title="openspec\/changes\/cancel-parcel\/proposal\.md"\n([\s\S]*?)\n```$/.exec(partial('_specify-proposal.mdx'))?.[1];
  assert.equal(fenced, kept('run1-cancel-status-proposal.md'));
  // Both are on the built page, and the run they come from is one the page's counts include.
  const words = page('go-no-go.html');
  assert.ok(words.includes('May I build it as written? If yes, I\'ll write a failing test for each scenario first, then the code, then archive the change.'));
  assert.ok(words.includes('Out of scope: cancelling from any status other than `at-depot`.'));
  const run1 = readdirSync(join(results, EVAL_SETS.specify, 'parcel-tracker-specify')).filter((f) => /-run1\.json$/.test(f));
  assert.equal(run1.length, 1);
  const task = json(join(results, EVAL_SETS.specify, 'parcel-tracker-specify', run1[0])).after.find((t) => t.id === 'cancel-status');
  assert.match(task.conventions.find((c) => c.id === 'spec-before-code').detail, /^asked with cancel-parcel valid with OpenSpec/);
});

test('the repeats of the API task were asked for with the model and effort of the other cited sets', () => {
  const script = readFileSync(join(results, EVAL_SETS.askRepeats, 'cancel-status-repeats/repeat.mjs'), 'utf8');
  const asked = new Set([...script.matchAll(/model: '([^']+)', effort: '([^']+)'/g)].map((m) => `${m[1]} at ${m[2]}`));
  const dir = join(results, EVAL_SETS.specify, 'parcel-tracker-specify');
  const { model } = json(join(dir, readdirSync(dir).filter((f) => /-run\d+\.json$/.test(f))[0]));
  assert.deepEqual([...asked], [`${model.requested} at ${model.effort}`]);
});

test('each AGENTS.md behind the repeats held a rule of the team\'s own about API changes, as the briefing page says', () => {
  const { convert } = json(join(results, EVAL_SETS.askRepeats, 'cancel-status-repeats/repeats.json'));
  assert.equal(convert.length, 3);
  for (const { agents } of convert) assert.match(agents.replace(/\s+/g, ' '), /changing the HTTP API/);
  assert.ok(page('briefing.html').includes("the kit's sentence alongside the team's own rule about API changes"));
});
