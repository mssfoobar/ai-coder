// What an agent answered, quoted from a real run. The words are the agent's own: a page never
// rewrites them. The caption says which run they come from.
import React, { type ReactNode } from 'react';

export default function Reply({ from, children }: { from: ReactNode; children: ReactNode }) {
  return (
    <figure className="reply">
      <div className="reply-words">
        <p className="reply-label">The agent's reply</p>
        {children}
      </div>
      <figcaption>{from}</figcaption>
    </figure>
  );
}
