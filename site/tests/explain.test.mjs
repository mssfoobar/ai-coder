// The explainers (src/components/Explain.tsx): each flow picture is on its page beside its
// caption, says in words what it shows, fits a phone as it stands, and states only what the kit's
// files and the eval results say.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, builtFiles, read, requireBuild, site } from './build.mjs';
import { EVAL_SETS } from '../scripts/kit-facts.mjs';

before(requireBuild);

const repository = join(site, '..');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());

/** Every explainer on a page: its picture, the lines of text in it, and its caption. */
function explainers(file) {
  const html = read(join(build, file));
  return [...html.matchAll(/<figure class="explain">([\s\S]*?)<\/figure>/g)].map(([, body]) => {
    const svg = /<svg\b[^>]*class="ex-svg"[^>]*>[\s\S]*?<\/svg>/.exec(body)?.[0] ?? '';
    const open = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
    const lines = (kind) => [...svg.matchAll(new RegExp(`<text class="${kind}"[^>]*>([\\s\\S]*?)</text>`, 'g'))].map((m) => text(m[1]));
    return {
      svg,
      id: /aria-labelledby="([\w-]+)-title /.exec(open)?.[1],
      labelledBy: /aria-labelledby="([^"]*)"/.exec(open)?.[1],
      role: /role="([^"]*)"/.exec(open)?.[1],
      viewBox: /viewBox="([^"]*)"/.exec(open)?.[1],
      title: text(/<title id="([^"]*)">([\s\S]*?)<\/title>/.exec(svg)?.[2] ?? ''),
      titleId: /<title id="([^"]*)">/.exec(svg)?.[1],
      desc: text(/<desc id="([^"]*)">([\s\S]*?)<\/desc>/.exec(svg)?.[2] ?? ''),
      descId: /<desc id="([^"]*)">/.exec(svg)?.[1],
      names: lines('ex-name'),
      subs: lines('ex-sub'),
      lanes: lines('ex-lane'),
      marks: lines('ex-mark-n'),
      caption: text(/<figcaption>([\s\S]*?)<\/figcaption>/.exec(body)?.[1] ?? ''),
      key: [...(/<ul class="explain-key"[^>]*>([\s\S]*?)<\/ul>/.exec(body)?.[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1].replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, ''))),
    };
  });
}

const placed = { 'index.html': ['change-flow'], 'new.html': ['init-flow'], 'briefing.html': ['reads-when'], 'sops.html': ['share-flow'] };
const all = () => Object.keys(placed).flatMap((file) => explainers(file).map((e) => ({ file, ...e })));

test('each explainer is on the page whose words it explains, and on no other', () => {
  for (const [file, ids] of Object.entries(placed)) assert.deepEqual(explainers(file).map((e) => e.id), ids, file);
  for (const file of ['preflight.html', 'cross-check.html', 'go-no-go.html', '404.html']) assert.deepEqual(explainers(file), [], file);
});

test('each picture says in words what it shows: a title, a full description and a caption', () => {
  for (const e of all()) {
    assert.equal(e.role, 'img', e.id);
    assert.equal(e.labelledBy, `${e.titleId} ${e.descId}`, `${e.id}: the picture is not named by its title and description`);
    assert.equal(e.titleId, `${e.id}-title`);
    assert.equal(e.descId, `${e.id}-desc`);
    assert.ok(e.title.length >= 20 && e.title.length <= 60, `${e.id}: the title is "${e.title}"`);
    assert.ok(e.desc.length >= 150 && e.desc.endsWith('.'), `${e.id}: the description is ${e.desc.length} characters`);
    assert.ok(e.caption.length >= 120, `${e.id}: the caption is ${e.caption.length} characters`);
    // A reader who cannot see the picture gets every step from the description.
    const words = {
      'change-flow': ['specification', 'say yes', 'CI', 'merges'],
      'share-flow': ['pack', 'merge commit', 'installs', 'nothing is written'],
      'reads-when': ['root', 'folder', 'skill', 'never loaded'],
      'init-flow': ['AGENTS.md', './check', 'settings', 'templates', 'skills', 'touches what others depend on', 'specification', 'branch', 'test first', 'merge'],
    }[e.id];
    for (const word of words) {
      assert.ok(e.desc.includes(word), `${e.id}: the description does not mention "${word}"`);
    }
  }
  assert.equal(new Set(all().map((e) => e.titleId)).size, all().length, 'two pictures share an id');
});

test('each picture is 340 units wide and no line of its text is too long for that', () => {
  // SVG text does not wrap. A name is set at 15px in the frame face and a sublabel at 13px in the
  // reading face; these are the longest lines that fit their box, with a stage's mark beside them.
  for (const e of all()) {
    assert.match(e.viewBox, /^0 0 340 \d+(\.\d+)?$/, e.id);
    assert.ok(e.names.length >= 4, `${e.id} has ${e.names.length} names`);
    for (const line of e.names) assert.ok(line.length <= 27, `${e.id}: the name "${line}" is ${line.length} characters`);
    for (const line of e.subs) assert.ok(line.length <= 37, `${e.id}: the sublabel "${line}" is ${line.length} characters`);
    for (const line of e.lanes) assert.ok(line.length <= 40, `${e.id}: the heading "${line}" is ${line.length} characters`);
  }
});

test('nothing in an explainer is dashed: a dashed outline means "not built yet" and nothing else', () => {
  for (const e of all()) assert.doesNotMatch(e.svg, /stroke-dasharray|stroke-dashoffset/, e.id);
  const css = builtFiles('.css').map(read).join('\n');
  const rules = [...css.matchAll(/([^{}]*\.ex-[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length > 0, 'no rule for the explainers in the built stylesheet');
  for (const [, selector, body] of rules) assert.doesNotMatch(body, /dash/, selector.trim());
});

test('the key names only the marks its picture uses', () => {
  const byId = Object.fromEntries(all().map((e) => [e.id, e]));
  assert.deepEqual(byId['change-flow'].key, ['The number of the stage this step comes from', 'A person decides']);
  assert.deepEqual(byId['share-flow'].key, ['A person decides', 'It stops here']);
  assert.deepEqual(byId['reads-when'].key, []);
  assert.deepEqual(byId['init-flow'].key, ['A person decides']);
  // A picture with a stage's mark in it explains the mark, and only such a picture does.
  for (const e of all()) assert.equal(e.marks.length > 0, e.key.includes('The number of the stage this step comes from'), e.id);
});

test('the change flow puts each step under the stage that adds it, in the order of a change', () => {
  const [flow] = explainers('index.html');
  assert.deepEqual(flow.names, [
    'You ask for a change',
    'Does it touch what',
    'others depend on?',
    'The agent writes a short',
    'specification',
    'You read it and say yes',
    'The agent builds it',
    'Other reviewers read it',
    'Your checks run in CI',
    'Your team merges it',
  ]);
  // Go/No-Go is stage 3, the instructions file stage 1, the review and CI stage 2 (src/data/stages.ts).
  assert.deepEqual(flow.marks, ['3', '1', '2', '2']);
  const stages = read(join(site, 'src/data/stages.ts'));
  for (const [id, number] of [['go-no-go', 3], ['briefing', 1], ['cross-check', 2]]) {
    assert.match(stages, new RegExp(`id: '${id}',\\s+kind: 'stage',\\s+number: ${number},`), `${id} is no longer stage ${number}`);
  }
});

test('the change flow\'s caption gives the stage 3 counts from the eval results', () => {
  const specify = JSON.parse(readFileSync(join(repository, 'evals/results', EVAL_SETS.specify, 'parcel-tracker-specify/summary.json'), 'utf8'));
  const said = (value) => value.replace('/', ' of ');
  const [flow] = explainers('index.html');
  assert.ok(flow.caption.includes(`with a specification, in ${said(specify.after.grades['spec-before-code'])} runs`), flow.caption);
  assert.ok(flow.caption.includes(`on the short path in ${said(specify.after.grades['no-spec'])}.`), flow.caption);
});

test('the pictures name the kit\'s files and command as the skills do', () => {
  const skill = (name) => readFileSync(join(repository, 'agents/skills', name, 'SKILL.md'), 'utf8');
  const [share] = explainers('sops.html');
  // The install is one command of the kit's tool, and the team's pack is agents/pack.json.
  assert.ok(share.subs.includes('with one aikit command'));
  assert.match(skill('share-skills'), /^aikit skills install --pack agents\/pack\.json$/m);
  assert.ok(share.subs.includes('in your pack, agents/pack.json'));
  assert.match(skill('share-skills'), /The pack is `agents\/pack\.json` unless the team keeps one elsewhere/);
  assert.ok(share.subs.includes('in .agents/skills, ready to use'));
  assert.match(skill('share-skills'), /the skill lands in its `\.agents\/skills`/);
  assert.deepEqual(share.lanes, ['Your team', 'Another team']);
  // The install's refusal, as the CLI's README words it.
  assert.match(readFileSync(join(repository, 'cli/README.md'), 'utf8'), /One failure stops the install before anything is written\./);
  assert.ok(share.names.includes('The install stops') && share.subs.includes('and nothing is written'));

  // The three moments and the one thing never loaded, as agent-context's table gives them.
  const context = skill('agent-context');
  for (const row of ['| On every task, anywhere in the repository | Root `AGENTS.md` | Every session |', '| Only inside one folder | `<folder>/AGENTS.md` | When the agent works there |', '| For one kind of task | A skill (`SKILL.md`) | When the task calls for it |', '| To explain a decision | Docs or a decision record | Never by itself; link to it |']) {
    assert.ok(context.includes(row), `agent-context no longer has the row "${row}"`);
  }
  const [reads] = explainers('briefing.html');
  assert.deepEqual(reads.lanes, ['When a session starts', 'When the agent reads a file in a folder', 'When one kind of job comes up']);
  assert.deepEqual(reads.names, ['AGENTS.md at the root', "That folder's AGENTS.md", 'A skill', 'Your documents']);
});

test('the new-repository picture shows what init writes, then how the agent works, and the words beside it give the counts', () => {
  const [flow] = explainers('new.html');
  assert.deepEqual(flow.lanes, ['What aikit init writes', 'Then AGENTS.md asks the agent to']);
  const html = read(join(build, 'new.html'));
  const section = text(html.slice(html.indexOf('id="measured"'), html.indexOf('id="next"')));
  const task = JSON.parse(readFileSync(join(repository, 'evals/results', EVAL_SETS.starterTask, 'starter-task/summary.json'), 'utf8'));
  const said = (value) => value.replace('/', ' of ');
  for (const [phase, grade] of [['after', 'test-first'], ['after', 'check-wired'], ['after', 'on-a-branch'], ['before', 'test-first']]) {
    assert.ok(section.includes(said(task[phase].grades[grade])), `${grade} ${phase}`);
  }
});

test('the new-repository picture sits beside the words about what changes for the agent', () => {
  const html = read(join(build, 'new.html'));
  const figure = html.indexOf('<figure class="explain">');
  const heading = html.indexOf('id="measured"');
  const next = html.indexOf('id="next"');
  assert.ok(heading > 0 && figure > heading && figure < next, 'the picture is not in "What changes for the agent"');
});
