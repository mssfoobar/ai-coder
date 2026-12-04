// The method: the assessment and the four stages that follow it (D454, D455).
// This is the one home of the stage names, what each one says and their states. Every drawing of the
// method (the stairs on the home page, the rail, the strip, the way on) reads this list.

import facts from './kit-facts.json';
import { variant, words } from './variants';

export type State = 'ready' | 'beta' | 'not-built';

/** A kit skill is ready, or ready in beta when its SKILL.md says `status: beta`. */
const skillState = (name: keyof typeof facts.skills): State =>
  facts.skills[name].status === 'beta' ? 'beta' : 'ready';

export interface Stop {
  id: 'assess' | 'set-up' | 'check' | 'specify' | 'share';
  kind: 'assessment' | 'stage';
  /** The stage number; the assessment has none. */
  number?: 1 | 2 | 3 | 4;
  /** The short name, used in the header, the rail and the strip. */
  name: string;
  /** The page title, where the stop has a page. */
  title?: string;
  /** Where the stop's link goes. A stop that is not built has none. */
  href?: string;
  /** The words of the link under the stop on the home page. A page's title is used when this is left out. */
  linkText?: string;
  state: State;
  /** What you do at this stop, in full sentences. */
  what: string;
  /** A design variant's short line for the picture, and the checklist's response to it. */
  line?: string;
  response?: string;
  /** What the kit gives you for it: one sentence, with the kit's own name for the part set as code. */
  kit: { before?: string; code?: string; after: string };
}

const asBuilt: Stop[] = [
  {
    id: 'assess',
    kind: 'assessment',
    name: 'Assess',
    title: 'Assess your repository',
    href: '/assess',
    state: skillState('agent-readiness'),
    what: `Before you change anything, your agent reads the repository and writes you a report. The report is a to-do list more than a grade, and near its top are the ${facts.criteria.startHere.length} things to do first. You run it again after each stage to see what moved.`,
    kit: { before: 'The kit\'s ', code: 'agent-readiness', after: ' skill does the assessment. A skill is a folder of written instructions that your agent follows.' },
  },
  {
    id: 'set-up',
    kind: 'stage',
    number: 1,
    name: 'Set up',
    title: 'Set your repository up',
    href: '/set-up',
    state: skillState('agent-context'),
    what: 'An agent can\'t follow rules that live only in your team\'s heads. So you write down how the repository works, in one short file that the agent reads at the start of every task.',
    kit: { before: 'The kit\'s ', code: 'agent-context', after: ' skill drafts the file from your repository and your answers, and waits for your yes.' },
  },
  {
    id: 'check',
    kind: 'stage',
    number: 2,
    name: 'Check',
    href: '/set-up#check',
    linkText: 'Check a change before it merges',
    state: skillState('verify-changes'),
    what: 'An agent will tell you its change works, and you shouldn\'t have to take its word. Your automated checks run on every change, and someone who didn\'t write it reviews it before it merges.',
    kit: { before: 'The kit\'s ', code: 'verify-changes', after: ' skill runs that review and lists what a person still has to look at.' },
  },
  {
    id: 'specify',
    kind: 'stage',
    number: 3,
    name: 'Specify',
    title: 'Specify a risky change',
    href: '/specify',
    state: skillState('specify-changes'),
    what: 'Some changes are costly to get wrong: an API that others call, stored data, a dependency, security. For those the agent writes a short specification and waits for your yes before any code. A small change skips all of this.',
    kit: { before: 'The kit\'s ', code: 'specify-changes', after: ' skill sets this up and writes each specification with you.' },
  },
  {
    id: 'share',
    kind: 'stage',
    number: 4,
    name: 'Share',
    title: 'Share how your team works',
    href: '/share',
    state: skillState('share-skills'),
    what: 'When your team keeps explaining the same job to its agent, such as a release or a new endpoint, you write the steps down once as a skill. Other teams can then take the skill from you.',
    kit: { before: 'The kit\'s ', code: 'share-skills', after: ' skill writes the skill with you and tests it in a new session.' },
  },
];

/** In a design variant a stop takes that variant's name, title and picture line; its facts stay. */
export const stops: Stop[] =
  variant === 'current'
    ? asBuilt
    : asBuilt.map((stop) => {
        const w = words[variant][stop.id];
        return { ...stop, name: w.name, line: w.line, response: w.response, ...(stop.title ? { title: w.title } : { linkText: w.title }) };
      });

export const stateWords: Record<State, string> = {
  ready: 'Ready',
  beta: 'Ready, in beta',
  'not-built': 'Not built yet',
};

/**
 * The pages, in reading order, for the back and next links at the end of a page. A side page
 * (`aside`) is off the main path: it links back to the page before it and on to the page after,
 * and the pages around it link past it.
 */
export const pages = [
  { path: '/', name: 'Start here' },
  { path: '/new', name: 'Start a new repository', aside: true },
  { path: '/assess', name: 'Assess your repository', stop: 'assess' },
  { path: '/set-up', name: 'Set your repository up', stop: 'set-up' },
  { path: '/specify', name: 'Specify a risky change', stop: 'specify' },
  { path: '/share', name: 'Share how your team works', stop: 'share' },
  { path: '/minimum', name: 'Is your project on AI Coder?', aside: true },
] as const;
/** A page's name as shown: a stage page takes its stop's title, which a design variant may reword. */
export function pageName(page: (typeof pages)[number]): string {
  const stop = 'stop' in page ? stops.find((s) => s.id === page.stop) : undefined;
  return stop?.title ?? page.name;
}

/**
 * The start-here criteria, split between the two stages that cover them: the ones you set up
 * (stage 1) and the ones that guard a change (stage 2). The titles come from the criteria table; a
 * test fails if the table's start-here list and this split stop matching.
 */
export const startHereByStage = {
  'set-up': ['agents_md', 'one_command_setup', 'tests_runnable'],
  check: ['ci_checks_on_change', 'independent_review', 'secrets_kept_out', 'agent_sandboxing'],
} as const;

export const kitUrl = 'https://github.com/mssfoobar/ai-coder';
