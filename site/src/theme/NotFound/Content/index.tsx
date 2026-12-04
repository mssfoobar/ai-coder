// The page a reader gets for an address the site does not have. It keeps the site's look and
// sends the reader to one of its pages.
import React from 'react';
import Link from '@docusaurus/Link';
import Heading from '@theme/Heading';
import { Stairs } from '../../../components/Marks';
import { pageName, pages } from '../../../data/stages';

export default function NotFoundContent() {
  return (
    <main className="container lost">
      <Stairs />
      <Heading as="h1">There is no page here</Heading>
      <p className="lost-lede">The address may be mistyped, or the page may have moved. These are the pages the site does have.</p>
      <ul>
        {pages.map((page) => (
          <li key={page.path}>
            <Link to={page.path}>{pageName(page)}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
