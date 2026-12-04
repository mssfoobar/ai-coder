// The marks, shared by the card on the home page, the rail and the way on.
// A square with its number = a stage; a triangle that points down = the assessment.
// Solid = the kit covers it today; a dashed outline = not built yet.
import React from 'react';
import clsx from 'clsx';
import { type Stop } from '../data/stages';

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

/** Words read before a stage's name, so a screen reader hears "Stage 1: Briefing". */
export function StageWords({ stop }: { stop: Stop }) {
  return stop.number ? <span className="sr-only">Stage {stop.number}: </span> : null;
}

/** The classes a stop carries wherever it is shown. */
export function stopClasses(stop: Stop) {
  return clsx(
    `stop--${stop.id}`,
    stop.kind === 'assessment' ? 'is-assessment' : 'is-stage',
    stop.state === 'not-built' ? 'is-not-built' : 'is-ready',
  );
}
