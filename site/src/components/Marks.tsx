// The marks, shared by the stairs on the home page, the rail, the strip and the way on.
// A square block with its number = a stage; a triangle on the ground = the assessment.
// Solid = the kit covers it today; a dashed outline = not built yet.
import React from 'react';
import clsx from 'clsx';
import { stops, type Stop } from '../data/stages';

export function Mark({ stop }: { stop: Stop }) {
  const solid = stop.state !== 'not-built';
  return (
    <span
      className={clsx('mark', stop.kind === 'assessment' ? 'mark--datum' : solid ? 'mark--solid' : 'mark--open')}
      aria-hidden="true">
      {stop.number}
    </span>
  );
}

/** Words read before a stage's name, so a screen reader hears "Stage 1: Set up". */
export function StageWords({ stop }: { stop: Stop }) {
  return stop.number ? <span className="sr-only">Stage {stop.number}: </span> : null;
}

/** The classes a stop carries wherever it is drawn. Its height on the stairs comes from stop--<id>. */
export function stopClasses(stop: Stop) {
  return clsx(
    `stop--${stop.id}`,
    stop.kind === 'assessment' ? 'is-assessment' : 'is-stage',
    stop.state === 'not-built' ? 'is-not-built' : 'is-ready',
  );
}

/**
 * The stairs, small: the ground for the assessment and one step for each stage, each one unit
 * taller than the last. A dot stands where the reader is. It is a picture only; the list beside it
 * carries the names, the links and "You are here".
 */
export function Stairs({ here }: { here?: Stop['id'] }) {
  return (
    <div className="stairs" aria-hidden="true">
      {stops.map((stop) => (
        <i key={stop.id} className={clsx(stopClasses(stop), here === stop.id && 'is-here')} />
      ))}
    </div>
  );
}
