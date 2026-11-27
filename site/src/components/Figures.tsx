// The drawings on the content pages. Each is a plain figure with a caption. A picture of a real
// screen is a Shot (Shot.tsx), not a drawing.
import React from 'react';

const Arrow = () => (
  <div className="arrow" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square">
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  </div>
);

/** What the assessment reads and what comes out. */
export function ReadsFlow() {
  return (
    <figure>
      <div className="flow">
        <div className="box">
          <strong>Your repository</strong>
          <span>The agent reads the files that git tracks and the git history. It changes nothing.</span>
        </div>
        <Arrow />
        <div className="box">
          <strong>Your agent</strong>
          <span>It checks each criterion and writes down what it found.</span>
        </div>
        <Arrow />
        <div className="box box--out">
          <strong>The report</strong>
          <span>It is written to a folder outside your repository.</span>
        </div>
      </div>
      <div className="flow-asks">
        <div className="box box--asks">
          <strong>Only if you allow it</strong>
          <span>Pull requests and branch rules on the service that hosts your repository. Issues in your issue tracker.</span>
        </div>
        <p>The agent asks before it starts. If you say no, the criteria that need these are marked "not checked".</p>
      </div>
      <figcaption>What the assessment reads, and where the report goes.</figcaption>
    </figure>
  );
}

/** What goes into AGENTS.md and what stays out of it. */
export function InOut() {
  return (
    <figure>
      <div className="in-out">
        <div className="box">
          <strong>Goes into the file</strong>
          <ul>
            <li>What the repository is for and where it is heading</li>
            <li>The guidelines the team follows</li>
            <li>Ways of working the team has agreed</li>
          </ul>
        </div>
        <div className="box">
          <strong>Stays out of the file</strong>
          <ul>
            <li>Versions of anything</li>
            <li>The status of work, and lists of releases</li>
            <li>Who is doing what</li>
            <li>Counts and measurements</li>
          </ul>
        </div>
      </div>
      <figcaption>For each fact that stays out, the file links to the place where it is kept.</figcaption>
    </figure>
  );
}
