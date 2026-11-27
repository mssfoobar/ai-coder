// Facts the pages show, read at build time from the kit's own files (scripts/kit-facts.mjs).
// A page uses these and never retypes a count, a title, a version or a command.
import React from 'react';
import CodeBlock from '@theme/CodeBlock';
import facts from '../data/kit-facts.json';
import { installCommandsFor } from '../data/install';
import { startHereByStage } from '../data/stages';
import Note from './Note';

const { criteria, skills, install } = facts;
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
        The {criteria.startHere.length} "Start here" items of the report, under the stage that covers each one. You put
        the items under Set up in place. The items under Check then protect every change. The titles are the ones the
        report uses.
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
