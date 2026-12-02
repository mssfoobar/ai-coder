// Where the reader is, on a content page: a rail on a wide screen, a strip under the header on a
// narrow one. Both draw the stairs with a dot on the reader's step, and both name every stage.
import React from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import { kitUrl, stops, type Stop } from '../data/stages';
import { Mark, StageWords, Stairs, stopClasses } from './Marks';

/** The stop whose page this is. Stage 2 lives inside the set-up page, so it is never "here". */
function useHere(): Stop['id'] | undefined {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/$/, '') || '/';
  return stops.find((s) => s.href === path)?.id;
}

function Item({ stop, here, compact }: { stop: Stop; here: boolean; compact?: boolean }) {
  const label = (
    <>
      {!compact && <Mark stop={stop} />}
      <StageWords stop={stop} />
      {stop.name}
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
    <Link to={stop.href} aria-current={here ? 'page' : undefined}>
      {label}
    </Link>
  );
}

/** The mark of the page's own stop, large, above its title. The home page has none. */
export function PageMark() {
  const here = useHere();
  const stop = stops.find((s) => s.id === here);
  return stop ? (
    <div className="page-mark">
      <Mark stop={stop} />
    </div>
  ) : null;
}

export function Rail() {
  const here = useHere();
  const pathname = useLocation().pathname.replace(/\/$/, '') || '/';
  return (
    <nav className="rail" aria-label="The method">
      <Link className="rail-top" to="/">
        Start here
      </Link>
      <Link className="rail-side" to="/new" aria-current={pathname === '/new' ? 'page' : undefined}>
        Start a new repository
      </Link>
      <Stairs here={here} />
      <ol className="route">
        {stops.map((stop) => (
          <li key={stop.id} className={stopClasses(stop)}>
            <Item stop={stop} here={here === stop.id} />
            {here === stop.id && <span className="here">You are here</span>}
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
    <nav className="strip" aria-label="Where you are in the method">
      <Stairs here={here} />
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
