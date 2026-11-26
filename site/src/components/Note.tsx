// A note: a bordered box with a sign plate at its top left. "Not built yet" notes are dashed.
import React, { type ReactNode } from 'react';
import clsx from 'clsx';

export default function Note({ plate, notBuilt, children }: { plate: string; notBuilt?: boolean; children: ReactNode }) {
  return (
    <aside className={clsx('note', notBuilt && 'note--not-built')} aria-label={plate}>
      <span className="plate">{plate}</span>
      {children}
    </aside>
  );
}
