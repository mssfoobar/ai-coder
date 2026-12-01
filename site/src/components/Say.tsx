// The words a reader gives their agent. With another label, the words someone gave an agent in an example.
import React, { type ReactNode } from 'react';

export default function Say({ label = 'Ask your agent', children }: { label?: string; children: ReactNode }) {
  return (
    <figure className="say">
      <figcaption>{label}</figcaption>
      <blockquote>{children}</blockquote>
    </figure>
  );
}
