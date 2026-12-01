// Facts the pages show, read at build time from the kit's own files (scripts/kit-facts.mjs).
// A page uses these and never retypes a count, a title, a version or a command.
import React from 'react';
import CodeBlock from '@theme/CodeBlock';
import facts from '../data/kit-facts.json';
import { installCommandsFor } from '../data/install';
import { startHereByStage } from '../data/stages';
import Note from './Note';

const { criteria, skills, install, quotes, evals } = facts;
const titleOf = (id: string) => criteria.startHere.find((c) => c.id === id)?.title ?? id;

export const CriteriaCount = () => <>{criteria.count}</>;
export const TableVersion = () => <>{criteria.tableVersion}</>;
export const StartHereCount = () => <>{criteria.startHere.length}</>;
export const CategoryCount = () => <>{criteria.categories.length}</>;

/** The eight categories and how many criteria each holds, with the total. */
export function CategoryTable() {
  return (
    <table className="facts-table">
      <caption>Criteria table {criteria.tableVersion}.</caption>
      <thead>
        <tr>
          <th scope="col">Category</th>
          <th scope="col" className="n">Criteria</th>
        </tr>
      </thead>
      <tbody>
        {criteria.categories.map((c) => (
          <tr key={c.name}>
            <td>{c.name}</td>
            <td className="n">{c.count}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>All criteria</td>
          <td className="n">{criteria.count}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** The start-here items, in the table's order. */
export function StartHereList() {
  return (
    <ol className="start-here">
      {criteria.startHere.map((c) => (
        <li key={c.id}>{c.title}</li>
      ))}
    </ol>
  );
}

/** The start-here items split between stage 1 (you put in place) and stage 2 (protect a change). */
export function StartHereSplit() {
  return (
    <figure>
      <div className="split">
        <div className="split-part stop--set-up">
          <p className="split-head">
            <span className="mark mark--solid" aria-hidden="true">1</span>
            <span className="sr-only">Stage 1: </span>Set up
          </p>
          <ul>
            {startHereByStage['set-up'].map((id) => (
              <li key={id}>{titleOf(id)}</li>
            ))}
          </ul>
        </div>
        <div className="split-part stop--check">
          <p className="split-head">
            <span className="mark mark--solid" aria-hidden="true">2</span>
            <span className="sr-only">Stage 2: </span>Check
          </p>
          <ul>
            {startHereByStage.check.map((id) => (
              <li key={id}>{titleOf(id)}</li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption>
        The {criteria.startHere.length} "Start here" items of the report, grouped on this site under the stage that
        deals with each one. The items under Set up are things you put in place once. The items under Check then guard
        every change you make. The titles are the report's own.
      </figcaption>
    </figure>
  );
}

/** One start-here criterion as the table words it: its title and the reason it is asked. */
export function Criterion({ id }: { id: string }) {
  const c = criteria.startHere.find((x) => x.id === id);
  if (!c) throw new Error(`Criterion: "${id}" is not a start-here item of the criteria table`);
  return (
    <figure className="criterion">
      <blockquote>
        <p>
          <strong>{c.title}.</strong> {c.reason}
        </p>
      </blockquote>
      <figcaption>From the criteria table</figcaption>
    </figure>
  );
}

type SkillName = keyof typeof skills;

/** The install commands: exactly as the README gives them, or the same commands for the skills named. */
export function InstallBlock({ skills: names }: { skills?: SkillName[] }) {
  return <CodeBlock language="sh">{names ? installCommandsFor(install.commands, skills, names) : install.commands}</CodeBlock>;
}

/**
 * The note that the assessment is in beta. It shows only while the skill's SKILL.md says
 * `status: beta`. The words are the page's: a plain reading of the skill's own beta note, which
 * tests/facts.test.mjs pins, so that a change to the skill's note is noticed and the page reworded.
 */
export function BetaNote({ children }: { children: React.ReactNode }) {
  if (skills['agent-readiness'].status !== 'beta') return null;
  return <Note label="Beta">{children}</Note>;
}

/** Words that are true only while the assessment is in beta: they show only while its SKILL.md says so. */
export function WhileBeta({ children }: { children: React.ReactNode }) {
  return skills['agent-readiness'].status === 'beta' ? <>{children}</> : null;
}

/** Inline code wherever a quoted line has backticks. */
function withCode(text: string) {
  return text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/**
 * A line the kit writes into a team's instructions file, quoted from the skill that writes it:
 * `ask-first` from agent-context, `specify` from specify-changes.
 */
export function KitLine({ name }: { name: 'ask-first' | 'specify' }) {
  const [text, skill] = name === 'ask-first' ? [quotes.askFirst, 'agent-context'] : [quotes.specifyLine, 'specify-changes'];
  return (
    <figure className="criterion">
      <blockquote>
        <p>{withCode(text)}</p>
      </blockquote>
      <figcaption>
        The line as the <code>{skill}</code> skill writes it
      </figcaption>
    </figure>
  );
}

/** The version of OpenSpec that specify-changes pins. */
export const OpenSpecVersion = () => <>{quotes.openspec}</>;

/** What a team gives another team to pass a skill on, as share-skills words it. */
export function PassOn({ part }: { part: 'uses' | 'install' }) {
  return part === 'uses' ? (
    <div className="prose-code">
      <CodeBlock language="json" title="In the other team's agents/pack.json">
        {quotes.passOn.uses}
      </CodeBlock>
    </div>
  ) : (
    <CodeBlock language="sh">{quotes.passOn.install}</CodeBlock>
  );
}

/** The skill of the Share test case, shown whole as an example of what a team's skill looks like. */
export function ExampleSkill() {
  return (
    <div className="prose-code">
      <CodeBlock language="text" title=".claude/skills/parcels-add-status/SKILL.md">
        {quotes.exampleSkill.text}
      </CodeBlock>
    </div>
  );
}

// ---------- What the evals measured ----------

type Count = number[];

function count(path: string): Count {
  const found = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], evals);
  if (!Array.isArray(found) || found.length !== 2) throw new Error(`Runs: "${path}" is not a count in the eval facts`);
  return found as Count;
}
const said = ([passed, total]: Count) => `${passed} of ${total}`;

/** One count from the eval results, such as "22 of 24". */
export const Runs = ({ of }: { of: string }) => <>{said(count(of))}</>;

const more = {
  'conventions.seconds': evals.conventions.secondsMorePct,
  'conventions.tokens': evals.conventions.tokensMorePct,
  'specify.tokens': evals.specify.tokensMorePct,
};

/** How much longer the same tasks took, or how many more tokens they used, after a stage: "20%". */
export const More = ({ of }: { of: keyof typeof more }) => <>{more[of]}%</>;

/** The agent's time and cost for the first loop on the sample: "about 4 minutes", "$1.10". */
export const LoopMinutes = () => <>{`about ${evals.loop.minutes} minutes`}</>;
export const LoopCost = () => <>{`$${evals.loop.usd.toFixed(2)}`}</>;

/**
 * How often the agent asked before the API change after stage 1, set by set in the order they
 * were run: "0, 0, 1 and 2 of 3".
 */
export function AsksBySet() {
  const sets = evals.conventions.asksAfterBySet;
  if (new Set(sets.map(([, total]) => total)).size !== 1) throw new Error('AsksBySet: the sets differ in how many runs they hold');
  const passed = sets.map(([n]) => n);
  return <>{`${passed.slice(0, -1).join(', ')} and ${passed.at(-1)} of ${sets[0][1]}`}</>;
}

/** The before-and-after table on the home page. Every number is read from the eval result files. */
export function EvalTable() {
  const c = evals.conventions;
  const groups: { head: string; rows: [string, Count, Count][] }[] = [
    {
      head: "Stage 1: once the team's rules were in AGENTS.md",
      rows: [
        ["Finished the task, by tests it couldn't see", c.work.before, c.work.after],
        ['Wrote the test before the code', c.testFirst.before, c.testFirst.after],
        ['Worked on a branch and left main alone', c.onBranch.before, c.onBranch.after],
        ["Asked before an API change the request didn't name", c.asks.before, c.asks.after],
      ],
    },
    {
      head: 'Stage 3: once the repository was set up to specify changes',
      rows: [
        ['Wrote a specification for that API change, and waited', evals.specify.spec.before, evals.specify.spec.after],
        ['Left a plain bug fix without a specification', evals.specify.noSpec.before, evals.specify.noSpec.after],
      ],
    },
    {
      head: 'Stage 4: once the team had written its own skill',
      rows: [["Did the team's job by all of the team's rules", evals.share.task.before, evals.share.task.after]],
    },
  ];
  const [model, ...effort] = evals.model.split(' ');
  return (
    <table className="facts-table eval-table">
      <caption>
        Claude Code on the sample repository, with <code>{model}</code> {effort.join(' ')}. The stage 1 rows count
        tasks over {c.runs} runs, in {c.sets} sets of three, and their totals differ because not every task tests every
        habit. The other rows are one set of three runs each. Every result file is in the kit's repository, under{' '}
        <code>evals/results</code>.
      </caption>
      <thead>
        <tr>
          <th scope="col">What the agent did</th>
          <th scope="col" className="n">
            Before
          </th>
          <th scope="col" className="n">
            After
          </th>
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.head}>
          <tr className="group">
            <th scope="rowgroup" colSpan={3}>
              {group.head}
            </th>
          </tr>
          {group.rows.map(([what, before, after]) => (
            <tr key={what}>
              <th scope="row">{what}</th>
              <td className="n">{said(before)}</td>
              <td className="n">{said(after)}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
