// The marks and the line, shared by the map, the rail, the strip and the foot line.
// Round = a stage, with its number; a diamond = the assessment. Solid = ready; a ring = not built yet.
import React from 'react';
import clsx from 'clsx';
import { stops, type Stop } from '../data/stages';

export function Mark({ stop }: { stop: Stop }) {
  const solid = stop.state !== 'not-built';
  return (
    <span
      className={clsx('mark', stop.kind === 'assessment' ? 'mark--diamond' : solid ? 'mark--solid' : 'mark--ring')}
      aria-hidden="true">
      {stop.number}
    </span>
  );
}

/** Words read before a stage's name, so a screen reader hears "Stage 1: Set up". */
export function StageWords({ stop }: { stop: Stop }) {
  return stop.number ? <span className="sr-only">Stage {stop.number}: </span> : null;
}

/**
 * How the stretch after a stop is drawn. The assessment sits beside the line, so its link to
 * stage 1 is a thin walkway, not the line. A stretch running to a stop that is not built yet is
 * dashed, and so is the stub after the last stop when that stop is not built.
 */
export function stretchOf(stop: Stop): 'walk' | 'solid' | 'dashed' {
  if (stop.kind === 'assessment') return 'walk';
  const next = stops[stops.indexOf(stop) + 1];
  return (next ?? stop).state === 'not-built' ? 'dashed' : 'solid';
}

/** The classes a stop carries on every drawing of the line. */
export function stopClasses(stop: Stop) {
  return clsx(
    `stop--${stop.id}`,
    stop.kind === 'assessment' ? 'is-assessment' : 'is-stage',
    stop.state === 'not-built' ? 'is-not-built' : 'is-ready',
    `stretch--${stretchOf(stop)}`,
  );
}
