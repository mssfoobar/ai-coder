// The words a reader gives their agent.
import React, { type ReactNode } from 'react';

export default function Say({ children }: { children: ReactNode }) {
  return (
    <figure className="say">
      <figcaption>Ask your agent</figcaption>
      <blockquote>{children}</blockquote>
    </figure>
  );
}
