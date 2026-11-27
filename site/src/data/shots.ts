// The pictures on the pages: real screens from one run of the kit, never drawn by hand.
//
// How they were made (27 Nov 2026), so that they can be taken again when the kit changes:
// - The repository in them is a throwaway sample named parcel-tracker: a small Node.js service with
//   five commits, written for these pictures. It holds no office code, names or secrets.
// - The kit was installed with the README's commands, and Claude Code was asked, in the words the
//   pages give, to assess the repository, to write an AGENTS.md, and then, from a new session, to
//   assess it again into the same folder. Between the two assessments the AGENTS.md the kit wrote
//   was merged and a workflow that runs the tests was added.
// - A report picture is the report's own HTML page in a browser 760 pixels wide, in light and in
//   dark, cut to the part the caption names.
// - A terminal picture is the session's screen, captured as text with its colours (tmux) and drawn
//   by a terminal emulator (xterm.js) in the site's code face, 78 columns wide, cut to whole lines.
//   No character was typed in or changed.
// - Each file is lossless WebP at twice its shown size. tests/shots.test.mjs checks that every file
//   is here, is the size this list says, and is small enough for the web.

export interface Shot {
  /** What the picture is of. A report has a light and a dark file; a terminal is dark in both themes. */
  kind: 'report' | 'terminal';
  /** The file's size in pixels: twice the size it is shown at. */
  width: number;
  height: number;
  /** What the picture shows, for a reader who cannot see it. */
  alt: string;
  /** The line under the picture. */
  caption: string;
}

export const shots = {
  'terminal-scope': {
    kind: 'terminal',
    width: 1558,
    height: 1672,
    alt: 'A terminal running Claude Code. The request reads: Assess this repository\'s readiness for AI coding agents. The agent has loaded the agent-readiness skill and listed the tracked files. It now asks about the scope: it proposes to read the whole repository, to read no hosted systems, to run no commands, and to write the report to a folder outside the repository. Four choices are offered: use the defaults, add a forge, type something else, or chat about it. The first, "Use defaults (Recommended)", is selected.',
    caption:
      'Claude Code in a terminal, on the sample repository. You type the request at the top. The agent answers with a question about what it may read.',
  },
  'terminal-summary': {
    kind: 'terminal',
    width: 1558,
    height: 822,
    alt: 'The end of the agent\'s summary in the terminal. Under "Not checked" it names three criteria that could not be checked, along with two start-here items and the three outcome signals from merged pull requests, because the repository has no git remote; it says to run the assessment again with the repository declared as the forge. Under "Judgement calls you may want to look at" it gives two: it treated the Dockerfile as meaning the application is deployed as a service, and it skipped the personal-data criterion although parcels store delivery addresses. The last line gives the path of the report, which ends in readiness.html.',
    caption:
      'The end of the agent\'s summary for the sample repository: what it could not check, two judgements it made, and the path of the report.',
  },
  'terminal-questions': {
    kind: 'terminal',
    width: 1558,
    height: 972,
    alt: 'A terminal running Claude Code, with a question from the agent-context skill. Four questions are named in a row: Changes, Ask first, Direction and Tools. The first is open: the repository has no contribution guide, CI or pull request template, so how should a change get in? The choices offered are "Branch + PR, human review", "Commit straight to main", "Leave it out for now", a line to type your own, and "Chat about this".',
    caption: 'The first of the four questions the agent asked about the sample repository.',
  },
  'terminal-proposal': {
    kind: 'terminal',
    width: 1558,
    height: 1422,
    alt: 'The agent\'s reply in the terminal. It says it wrote AGENTS.md at the repository root as a proposal and has not committed it, then shows the file in full: one paragraph on what the project is, with a link to the README; two guidelines, to work on a branch and open a pull request, and to ask before adding a dependency or changing the HTTP API; and two ways of working, to write a failing test first and to run the tests before a pull request. It ends: every line comes from the README or from your answers.',
    caption:
      'The AGENTS.md the agent proposed for the sample repository. Below this it lists what it left out and why, and waits for an answer.',
  },
  'report-first': {
    kind: 'report',
    width: 1490,
    height: 2132,
    alt: 'The top of a readiness report. The title is "Agentic readiness", with the revision and the time below it. The Score part says level 1 of 5, 7.7% of criteria pass, names five criteria that were not checked, and ends "5 of 7 start-here items are open; 32 other criteria are open." The Start here part says "Do these first, in this order." Item 1, AGENTS.md, is marked To do: it says what was found, proposes a fix and says when the item is done. Item 2, tests exist and run with one command, is marked Done.',
    caption:
      'The top of the first report for the sample repository: the score, then the "Start here" list. Item 1 is to do and item 2 is done.',
  },
  'report-start-here': {
    kind: 'report',
    width: 1490,
    height: 1468,
    alt: 'The Start here part of a readiness report. It opens: "Do these first, in this order. Each one makes every later change safer for an agent to make." Item 1, AGENTS.md, is marked To do: no root AGENTS.md or CLAUDE.md was found, and the report proposes adding one and says when the item is done. Item 2, tests exist and run with one command, is marked Done. Item 3, CI runs the checks on every change, is marked To do: there is no CI at all, and the report proposes a workflow that runs the tests on every pull request.',
    caption:
      'The first three of the seven "Start here" items in the first report for the sample repository. Two are to do, each with a proposed fix, and one is done.',
  },
  'report-second': {
    kind: 'report',
    width: 1490,
    height: 1418,
    alt: 'The Start here part of a second readiness report. Items 1 to 4 are marked Done: AGENTS.md, tests exist and run with one command, CI runs the checks on every change, and one command sets up and starts what is needed. Each says what was found. Item 5, independent review of every change, is marked Not checked, and says to run the assessment again and declare forge access at the start. The picture ends there; the list has two more items.',
    caption:
      'The first five of the seven "Start here" items in the second report for the sample repository. Four are done. The fifth was not checked, and the report says how to have it checked.',
  },
  'report-changes': {
    kind: 'report',
    width: 1490,
    height: 570,
    alt: 'A part of a readiness report headed "Changes since the last comparable report". It lists four criteria that went from FAIL to PASS: CI runs the checks on every change, AGENTS.md, the merge bar is written down, and risk-scaled approval. Each names the revision it is compared with.',
    caption: 'The second report for the sample repository lists what changed since the first.',
  },
} as const satisfies Record<string, Shot>;

export type ShotName = keyof typeof shots;
