// The home page's picture of the method: one checklist card, as a flight crew reads before a flight.
// Each line names what is checked and the state it has to reach. Under the card, five columns say
// what you do at each stop and what the kit gives you for it.
import React from 'react';
import Link from '@docusaurus/Link';
import { stops, stateWords, type Stop } from '../data/stages';
import { formerAnchors } from '../data/redirects';
import { Mark, StageWords, stopClasses } from './Marks';

const stateLine = (stop: Stop) => (stop.number ? `Stage ${stop.number}, ${stateWords[stop.state].toLowerCase()}` : stateWords[stop.state]);

function Card() {
  return (
    <div className="checklist-card">
      <p className="checklist-title">Before an agent works here</p>
      <ol className="checklist">
        {stops.map((stop) => (
          <li key={stop.id} className={stopClasses(stop)}>
            <Mark stop={stop} />
            <a className="checklist-name" href={`#${stop.id}`}>
              <StageWords stop={stop} />
              {stop.name}
            </a>
            <span className="checklist-line">
              <span>{stop.card.checked}</span>
              <i aria-hidden="true" />
              <strong>{stop.card.reads}</strong>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function Checklist() {
  return (
    <>
      <div className="card-side">
        <div className="idea">
          <h2 id="method">The whole method fits on one card</h2>
          <p>
            Flight crews read a short checklist before every flight, however experienced they are. This one is for a
            repository where a coding agent works. Each line names something to have in place there, and what the line
            has to read.
          </p>
        </div>
        <Card />
      </div>
      <ol className="map">
        {stops.map((stop) => (
          <li key={stop.id} id={stop.id} className={`step ${stopClasses(stop)}`}>
            {/* The stop's anchor before the rename, so a link shared then still lands here. */}
            <div className="step-top" id={formerAnchors[stop.id]}>
              <Mark stop={stop} />
              <h3>{stop.name}</h3>
              <span className="state">{stateLine(stop)}</span>
            </div>
            <div className="step-detail">
              <p>{stop.what}</p>
              <p className="step-kit">
                {stop.kit.before}
                {stop.kit.code && <code>{stop.kit.code}</code>}
                {stop.kit.after}
              </p>
              {stop.href && stop.title && (
                <p className="step-link">
                  <Link to={stop.href}>{stop.title}</Link>
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {/* The dashed mark is explained only while a stage carries it. */}
      {stops.some((stop) => stop.state === 'not-built') && (
        <p className="map-key">
          <span className="key key--open" aria-hidden="true" />A stage drawn in a dashed outline is not built yet.
        </p>
      )}
    </>
  );
}
