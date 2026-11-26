// The line on a content page: a rail on a wide screen, a strip under the band on a narrow one.
// "You are here" is a plate and bold lettering; the mark never changes.
import React from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import clsx from 'clsx';
import { kitUrl, stops, type Stop } from '../data/stages';
import { Mark, StageWords, stopClasses } from './Line';

/** The stop whose page this is. Stage 2 lives inside the set-up page, so it is never "here". */
function useHere(): Stop['id'] | undefined {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/$/, '') || '/';
  return stops.find((s) => s.href === path)?.id;
}

function Item({ stop, here, compact }: { stop: Stop; here: boolean; compact?: boolean }) {
  const label = (
    <>
      <Mark stop={stop} />
      <StageWords stop={stop} />
      {compact ? <b>{stop.name}</b> : stop.name}
    </>
  );
  if (!stop.href) {
    return (
      <span className="later">
        {label}
        {!compact && <small>Not built yet</small>}
        {compact && <span className="sr-only">, not built yet</span>}
      </span>
    );
  }
  return (
    <Link to={stop.href} aria-current={here ? 'page' : undefined} className={clsx(here && 'is-here')}>
      {label}
    </Link>
  );
}

export function Rail() {
  const here = useHere();
  return (
    <nav className="rail" aria-label="The line">
      <Link className="rail-top" to="/">
        Start here
      </Link>
      <p className="rail-title">The line</p>
      <ol className="route">
        {stops.map((stop) => (
          <li key={stop.id} className={stopClasses(stop)}>
            <Item stop={stop} here={here === stop.id} />
            {here === stop.id && <span className="plate here">You are here</span>}
          </li>
        ))}
      </ol>
      <p className="rail-more">
        <Link href={kitUrl}>The kit on GitHub</Link>
      </p>
    </nav>
  );
}

export function Strip() {
  const here = useHere();
  return (
    <nav className="strip" aria-label="Where you are on the line">
      <ol>
        {stops.map((stop) => (
          <li key={stop.id} className={stopClasses(stop)}>
            <Item stop={stop} here={here === stop.id} compact />
          </li>
        ))}
      </ol>
    </nav>
  );
}
