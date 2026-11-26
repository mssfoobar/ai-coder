// The foot line: at the end of every page the line runs on to the next stop.
import React from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import clsx from 'clsx';
import { pages, stops } from '../data/stages';
import { Mark, stopClasses } from './Line';

export default function NextStop() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/$/, '') || '/';
  const at = pages.findIndex((p) => p.path === path);
  if (at < 0) return null;
  const back = pages[at - 1];
  const next = pages[at + 1];
  const nextStop = next && 'stop' in next ? stops.find((s) => s.id === next.stop) : undefined;
  return (
    <nav className={clsx('onward', nextStop && stopClasses(nextStop), !next && 'is-end')} aria-label="Previous and next page">
      {back && (
        <Link className="onward-back" to={back.path}>
          <small>Back</small>
          <span>{back.name}</span>
        </Link>
      )}
      {next && (
        <Link className="onward-next" to={next.path}>
          {nextStop && <Mark stop={nextStop} />}
          <small>Next</small>
          <span>{next.name}</span>
        </Link>
      )}
    </nav>
  );
}
