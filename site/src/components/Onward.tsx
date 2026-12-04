// The way on: every page ends with the page before and the page after.
import React from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import clsx from 'clsx';
import { pageName, pages, stops } from '../data/stages';
import { Mark } from './Marks';

const Arrow = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" aria-hidden="true">
    <path d="M4 12h15M13 6l6 6-6 6" />
  </svg>
);

export default function Onward() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/$/, '') || '/';
  const here = pages.find((p) => p.path === path);
  if (!here) return null;
  // A side page keeps its neighbours; every other page links past side pages.
  const way = pages.filter((p) => p === here || !('aside' in p));
  const at = way.indexOf(here);
  const back = way[at - 1];
  const next = way[at + 1];
  const nextStop = next && 'stop' in next ? stops.find((s) => s.id === next.stop) : undefined;
  return (
    <nav className={clsx('onward', !next && 'is-end')} aria-label="Previous and next page">
      {back && (
        <Link className="onward-back" to={back.path}>
          <small>Back</small>
          <span>{pageName(back)}</span>
        </Link>
      )}
      {next && (
        <Link className="onward-next" to={next.path}>
          <small>Next</small>
          <span>
            {nextStop && <Mark stop={nextStop} />}
            {pageName(next)}
            <Arrow />
          </span>
        </Link>
      )}
    </nav>
  );
}
