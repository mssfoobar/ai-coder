// A note: a quiet panel that opens with its label. A "Not built yet" note has a dashed outline,
// the same mark a stage that is not built carries on the card.
import React, { type ReactNode } from 'react';
import clsx from 'clsx';

export default function Note({ label, notBuilt, children }: { label: string; notBuilt?: boolean; children: ReactNode }) {
  return (
    <aside className={clsx('note', notBuilt && 'note--not-built')} aria-label={label}>
      <strong className="note-label">{label}</strong>
      {children}
    </aside>
  );
}
