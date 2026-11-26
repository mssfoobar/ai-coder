// The one button at the top of a page: square, with a drawn arrow.
import React, { type ReactNode } from 'react';
import Link from '@docusaurus/Link';

export default function Button({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="ac-button" to={to}>
      {children}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 12h15M13 6l6 6-6 6" />
      </svg>
    </Link>
  );
}
