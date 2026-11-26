// The home page's map: the assessment beside the line, then the four stages on it.
import React from 'react';
import Link from '@docusaurus/Link';
import { stops, stateWords } from '../data/stages';
import { Mark, StageWords, stopClasses } from './Line';

export default function LineMap() {
  return (
    <>
      <ol className="map">
        {stops.map((stop) => (
          <li key={stop.id} className={`map-stop ${stopClasses(stop)}`}>
            <Mark stop={stop} />
            <h3>
              <StageWords stop={stop} />
              {stop.name}
            </h3>
            <span className="state-plate">{stateWords[stop.state]}</span>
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
              <p>
                <Link to={stop.href}>{stop.title}</Link>
              </p>
            )}
          </li>
        ))}
      </ol>
      <ul className="map-key" aria-label="How to read the line">
        <li>
          <span className="key key--diamond" aria-hidden="true" />
          The assessment, beside the line
        </li>
        <li>
          <span className="key key--solid" aria-hidden="true" />A stage the kit covers today
        </li>
        <li>
          <span className="key key--ring" aria-hidden="true" />A stage that is not built yet
        </li>
        <li>You can stop after any stage. What you have still works.</li>
      </ul>
    </>
  );
}
