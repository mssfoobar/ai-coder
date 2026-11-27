// The home page's picture: the method as stairs. The assessment is the ground you stand on; each
// stage is one step higher. Under the ground line, the same five columns say what each one is.
import React from 'react';
import Link from '@docusaurus/Link';
import { stops, stateWords } from '../data/stages';
import { Mark, StageWords, Stairs, stopClasses } from './Marks';

export default function Climb() {
  return (
    <>
      <h2 className="sr-only">The method: the assessment and four stages</h2>
      {/* On a narrow screen the stairs turn on their side, so this small drawing shows the whole climb first. */}
      <nav className="climb-index" aria-label="The method at a glance">
        <Stairs />
        <ol>
          {stops.map((stop) => (
            <li key={stop.id} className={stopClasses(stop)}>
              <a href={`#${stop.id}`}>
                <StageWords stop={stop} />
                {stop.name}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <ol className="map">
        {stops.map((stop) => (
          <li key={stop.id} id={stop.id} className={`step ${stopClasses(stop)}`}>
            <div className="step-top">
              <Mark stop={stop} />
              <h3>
                <StageWords stop={stop} />
                {stop.name}
              </h3>
              <span className="state">{stateWords[stop.state]}</span>
            </div>
            <div className="step-detail">
              <p>{stop.sentence}</p>
              <dl>
                {stop.youDo && (
                  <>
                    <dt>You do</dt>
                    <dd>{stop.youDo}</dd>
                  </>
                )}
                {stop.youGet && (
                  <>
                    <dt>You get</dt>
                    <dd>{stop.youGet}</dd>
                  </>
                )}
                <dt>From the kit</dt>
                <dd>
                  {stop.kit.skill && <code>{stop.kit.skill}</code>}
                  {stop.kit.skill && stop.kit.words && ' '}
                  {stop.kit.words}
                </dd>
              </dl>
              {stop.href && stop.title && (
                <p className="step-link">
                  <Link to={stop.href}>{stop.title}</Link>
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      <ul className="map-key" aria-label="How to read the stairs">
        <li>
          <span className="key key--datum" aria-hidden="true" />
          The assessment
        </li>
        <li>
          <span className="key key--solid" aria-hidden="true" />A stage the kit covers today
        </li>
        <li>
          <span className="key key--open" aria-hidden="true" />A stage that is not built yet
        </li>
        <li>You can stop after any stage. What you have still works.</li>
      </ul>
    </>
  );
}
