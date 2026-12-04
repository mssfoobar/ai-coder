// The home page's picture: the method as stairs. The assessment is the ground you stand on; each
// stage is one step higher. Under the ground line, the same five columns say what you do at each
// one and what the kit gives you for it.
import React from 'react';
import Link from '@docusaurus/Link';
import { stops, stateWords } from '../data/stages';
import { Mark, StageWords, Stairs, stopClasses } from './Marks';
import { variant } from '../data/variants';
import { VariantClimb } from './Variant';

export default function Climb() {
  // A design variant draws its own picture (AOH-10738); see Variant.tsx.
  if (variant !== 'current') return <VariantClimb />;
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
              <p>{stop.what}</p>
              <p className="step-kit">
                {stop.kit.before}
                {stop.kit.code && <code>{stop.kit.code}</code>}
                {stop.kit.after}
              </p>
              {stop.href && (stop.linkText ?? stop.title) && (
                <p className="step-link">
                  <Link to={stop.href}>{stop.linkText ?? stop.title}</Link>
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
          <span className="key key--solid" aria-hidden="true" />One of the four stages
        </li>
        {/* The dashed mark is explained only while a stage carries it. */}
        {stops.some((stop) => stop.state === 'not-built') && (
          <li>
            <span className="key key--open" aria-hidden="true" />A stage that is not built yet
          </li>
        )}
      </ul>
    </>
  );
}
