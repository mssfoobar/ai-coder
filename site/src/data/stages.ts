// The method: the assessment and the four stages that follow it (D454, D455).
// This is the one home of the stage names, their sentences and their states. Every drawing of the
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
  state: State;
  sentence: string;
  youDo?: string;
  youGet?: string;
  /** The kit part, as words; a skill name is wrapped in code by the map. */
  kit: { skill?: string; words?: string };
}

export const stops: Stop[] = [
  {
    id: 'assess',
    kind: 'assessment',
    name: 'Assess',
    title: 'Assess your repository',
    href: '/assess',
    state: skillState('agent-readiness'),
    sentence:
      'Find where you are. Your agent reads your repository and writes a to-do list. It changes nothing. Do it before you start and again after each stage.',
    youGet: `A report that names up to ${facts.criteria.startHere.length} things to do first.`,
    kit: { skill: 'agent-readiness' },
  },
  {
    id: 'set-up',
    kind: 'stage',
    number: 1,
    name: 'Set up',
    title: 'Set your repository up',
    href: '/set-up',
    state: skillState('agent-context'),
    sentence: 'Tell the agent how your repository works.',
    youDo: 'Write the instructions an agent reads first. Make set-up one command and the tests one command.',
    kit: { skill: 'agent-context' },
  },
  {
    id: 'check',
    kind: 'stage',
    number: 2,
    name: 'Check',
    href: '/set-up#check',
    state: skillState('verify-changes'),
    sentence: 'Nothing merges unchecked.',
    youDo:
      'Run the checks on every change. Have each change reviewed by someone who did not write it. Keep secrets out and the agent in a sandbox.',
    kit: { skill: 'verify-changes' },
  },
  {
    id: 'specify',
    kind: 'stage',
    number: 3,
    name: 'Specify',
    state: 'not-built',
    sentence: 'Agree the change in plain words before the code.',
    youDo: 'Write a short specification. A person approves it before the agent builds.',
    kit: { words: 'A guided set-up' },
  },
  {
    id: 'share',
    kind: 'stage',
    number: 4,
    name: 'Share',
    state: 'not-built',
    sentence: 'Turn what your team knows into skills.',
    youDo:
      'Write down how your team does a kind of work, as a skill any agent can load. Carry skills to other teams.',
    kit: { skill: 'aikit', words: 'carries skills today; the rest is being built.' },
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
