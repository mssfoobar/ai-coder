// The addresses the pages had before the stops were renamed (AOH-10738), and where each one goes
// now. plugins/redirects.ts writes a page at each old address after the build; the home page keeps
// each old in-page anchor inside the stop it named. Links shared before the rename keep working.
// No imports: the build plugin and the tests read this file in Node.

export interface Redirect {
  /** The old address. */
  from: string;
  /** The page it goes to now. */
  to: string;
  /** Sections of the old page that are now on another page: a fragment naming one goes there. */
  moved?: { to: string; ids: string[] };
}

export const redirects: Redirect[] = [
  { from: '/assess', to: '/preflight' },
  // Stage 2 was the second half of the set-up page; it has a page of its own now, and its heading
  // ids moved with it.
  { from: '/set-up', to: '/briefing', moved: { to: '/cross-check', ids: ['check', 'again'] } },
  { from: '/specify', to: '/go-no-go' },
  { from: '/share', to: '/sops' },
];

/** The home page's anchor for each stop before the rename, by the stop's id now. */
export const formerAnchors = {
  preflight: 'assess',
  briefing: 'set-up',
  'cross-check': 'check',
  'go-no-go': 'specify',
  sops: 'share',
} as const;
