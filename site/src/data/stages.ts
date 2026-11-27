// The method: the assessment and the four stages that follow it (D454, D455).
// This is the one home of the stage names, what each one says and their states. Every drawing of the
// method (the stairs on the home page, the rail, the strip, the way on) reads this list.

import facts from './kit-facts.json';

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
  /** What the kit gives you for it: one sentence, with the kit's own name for the part set as code. */
  kit: { before?: string; code?: string; after: string };
}

export const stops: Stop[] = [
  {
    id: 'assess',
    kind: 'assessment',
    name: 'Assess',
    title: 'Assess your repository',
    href: '/assess',
    state: skillState('agent-readiness'),
    what: `Your agent reads your repository and writes a report: a to-do list that begins with up to ${facts.criteria.startHere.length} things to do first. You run the assessment before you start, and again after each stage.`,
    kit: { before: 'The kit\'s ', code: 'agent-readiness', after: ' skill does the assessment.' },
  },
  {
    id: 'set-up',
    kind: 'stage',
    number: 1,
    name: 'Set up',
    title: 'Set your repository up',
    href: '/set-up',
    state: skillState('agent-context'),
    what: 'You write down how your repository works, in a file that an agent reads at the start of every task.',
    kit: { before: 'The kit\'s ', code: 'agent-context', after: ' skill writes the file with you.' },
  },
  {
    id: 'check',
    kind: 'stage',
    number: 2,
    name: 'Check',
    href: '/set-up#check',
    linkText: 'Check a change before it merges',
    state: skillState('verify-changes'),
    what: 'Every change is checked before it merges: your automated checks run on it, and someone who did not write it reviews it.',
    kit: { before: 'The kit\'s ', code: 'verify-changes', after: ' skill reviews a change before it merges.' },
  },
  {
    id: 'specify',
    kind: 'stage',
    number: 3,
    name: 'Specify',
    state: 'not-built',
    what: 'Before the agent writes any code, you write a short description of the change you want, called a specification, and a person approves it.',
    kit: { after: 'The kit will have a guided set-up for this stage. It is not built yet.' },
  },
  {
    id: 'share',
    kind: 'stage',
    number: 4,
    name: 'Share',
    state: 'not-built',
    what: 'You write down how your team does one kind of work as a skill that any agent can follow, and you pass your skills on to other teams.',
    kit: {
      before: 'The kit\'s command-line tool, ',
      code: 'aikit',
      after: ', already carries skills to a workplace that has no internet connection. The rest of this stage is not built yet.',
    },
  },
];

export const stateWords: Record<State, string> = {
  ready: 'Ready',
  beta: 'Ready, in beta',
  'not-built': 'Not built yet',
};

/** The pages, in reading order, for the back and next links at the end of a page. */
export const pages = [
  { path: '/', name: 'Start here' },
  { path: '/assess', name: 'Assess your repository', stop: 'assess' },
  { path: '/set-up', name: 'Set your repository up', stop: 'set-up' },
] as const;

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
