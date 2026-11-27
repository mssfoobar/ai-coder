// The foot: two short lines on the ground line.
import React from 'react';
import Link from '@docusaurus/Link';
import { kitUrl } from '../../data/stages';

export default function Footer() {
  return (
    <footer className="foot">
      <span>AI Coder. For ST Engineering staff only.</span>
      <span>
        Something wrong or missing? <Link href={`${kitUrl}/issues`}>Open an issue</Link> on the kit's repository.
      </span>
    </footer>
  );
}
