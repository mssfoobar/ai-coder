// The drawings on the content pages. Each is a plain figure with a caption; none is a real result.
import React from 'react';
import facts from '../data/kit-facts.json';

const Arrow = () => (
  <div className="arrow" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12h17M14 6l6 6-6 6" />
    </svg>
  </div>
);

/** The report, top to bottom, in its four parts. Row height shows relative size. */
export function ReportSheet() {
  const startHere = facts.criteria.startHere.length;
  return (
    <figure>
      <div
        className="sheet"
        role="img"
        aria-label="The report has four parts, in this order: level and score, start here, to do, and what passed. Read start here first.">
        <div className="sheet-row">
          <b>1</b>
          <strong>Level and score</strong>
          <span>One line. A summary, not a target.</span>
        </div>
        <div className="sheet-row tall first-to-read">
          <b>2</b>
          <strong>Start here</strong>
          <span>Up to {startHere} things to do first, in order. Read this part first.</span>
        </div>
        <div className="sheet-row taller">
          <b>3</b>
          <strong>To do</strong>
          <span>Every other criterion that is not done, by category, with what was found.</span>
        </div>
        <div className="sheet-row shut">
          <b>4</b>
          <strong>What passed</strong>
          <span>Closed until you open it. Each result shows its evidence.</span>
        </div>
      </div>
      <figcaption>The report, top to bottom. A drawing, not a real result.</figcaption>
    </figure>
  );
}

/** What the assessment reads and what comes out. */
export function ReadsFlow() {
  return (
    <figure>
      <div className="flow">
        <div className="box">
          <strong>Your repository</strong>
          <span>Tracked files and git history. Nothing in it is changed.</span>
        </div>
        <Arrow />
        <div className="box">
          <strong>Your agent</strong>
          <span>Checks each criterion and records what it found.</span>
        </div>
        <Arrow />
        <div className="box box--out">
          <strong>The report</strong>
          <span>Written to a folder outside your repository.</span>
        </div>
      </div>
      <div className="flow-asks">
        <div className="box box--asks">
          <strong>Only if you allow it</strong>
          <span>Pull requests and branch rules on your forge. Your issue tracker.</span>
        </div>
        <p>The agent asks before it starts. Say no and those criteria read "not checked".</p>
      </div>
      <figcaption>What goes in and what comes out.</figcaption>
    </figure>
  );
}

/** What goes into AGENTS.md and what stays out of it. */
export function InOut() {
  return (
    <figure>
      <div className="in-out">
        <div className="box">
          <strong>Goes in</strong>
          <ul>
            <li>What the repository is for and where it is heading</li>
            <li>The guidelines the team follows</li>
            <li>Ways of working the team has agreed</li>
          </ul>
        </div>
        <div className="box box--asks">
          <strong>Stays out, as a link</strong>
          <ul>
            <li>Versions of anything</li>
            <li>The status of work, and lists of releases</li>
            <li>Who is doing what</li>
            <li>Counts and measurements</li>
          </ul>
        </div>
      </div>
      <figcaption>What goes in changes slowly. What stays out changes every week, so it lives where it changes.</figcaption>
    </figure>
  );
}
