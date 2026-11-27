// Facts the pages show, read at build time from the kit's own files (scripts/kit-facts.mjs).
// A page uses these and never retypes a count, a title, a version or a command.
import React from 'react';
import CodeBlock from '@theme/CodeBlock';
import facts from '../data/kit-facts.json';
import { startHereByStage } from '../data/stages';
import Note from './Note';

const { criteria, skills, install } = facts;
const titleOf = (id: string) => criteria.startHere.find((c) => c.id === id)?.title ?? id;

export const CriteriaCount = () => <>{criteria.count}</>;
export const TableVersion = () => <>{criteria.tableVersion}</>;
export const StartHereCount = () => <>{criteria.startHere.length}</>;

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

/** The start-here items split between stage 1 (you set up) and stage 2 (guard a change). */
export function StartHereSplit() {
  return (
    <figure>
      <div className="split">
        <div className="split-part stop--set-up">
          <p className="split-head">
            <span className="mark mark--solid" aria-hidden="true">1</span>
            <span className="sr-only">Stage 1: </span>Set up: you set these up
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
            <span className="sr-only">Stage 2: </span>Check: these guard a change
          </p>
          <ul>
            {startHereByStage.check.map((id) => (
              <li key={id}>{titleOf(id)}</li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption>
        The {criteria.startHere.length} start-here items of the report, by the stage that covers them. Titles as the
        criteria table words them.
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

/** The install commands, exactly as the README gives them. */
export function InstallBlock() {
  return <CodeBlock language="sh">{install.commands}</CodeBlock>;
}

/** The assessment's beta note, in the skill's own words. */
export function BetaNote() {
  const note = skills['agent-readiness'].betaNote;
  if (!note) return null;
  return (
    <Note label="Beta">
      <p>{note}</p>
    </Note>
  );
}
