// The method: the assessment and the four stages that follow it (D454, D455), named as the lines of a
// flight crew's checklist (AOH-10738): Preflight, Briefing, Cross-Check, Go/No-Go and SOPs.
// This is the one home of the stage names, what each one says and their states. Every place the
// method is shown (the card on the home page, the rail, the strip, the way on) reads this list.

import facts from './kit-facts.json';

export type State = 'ready' | 'beta' | 'not-built';

/** A kit skill is ready, or ready in beta when its SKILL.md says `status: beta`. */
const skillState = (name: keyof typeof facts.skills): State =>
  facts.skills[name].status === 'beta' ? 'beta' : 'ready';

export interface Stop {
  id: 'preflight' | 'briefing' | 'cross-check' | 'go-no-go' | 'sops';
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
  /** The stop's line on the card: what is checked, and the state it has to reach. */
  card: { checked: string; reads: string };
  /** What you do at this stop, in full sentences. */
  what: string;
  /** What the kit gives you for it: one sentence, with the kit's own name for the part set as code. */
  kit: { before?: string; code?: string; after: string };
}

export const stops: Stop[] = [
  {
    id: 'preflight',
    kind: 'assessment',
    name: 'Preflight',
    title: 'Preflight your repository',
    href: '/preflight',
    state: skillState('agent-readiness'),
    card: { checked: 'Repository', reads: 'Read, nothing changed' },
    what: `Before you change anything, your agent reads the repository and writes you a report. The report is a to-do list more than a grade, and near its top are the ${facts.criteria.startHere.length} things to do first. You run it again after each stage to see what moved.`,
    kit: { before: 'The kit\'s ', code: 'agent-readiness', after: ' skill does the assessment. A skill is a folder of written instructions that your agent follows.' },
  },
  {
    id: 'briefing',
    kind: 'stage',
    number: 1,
    name: 'Briefing',
    title: 'Brief your agent',
    href: '/briefing',
    state: skillState('agent-context'),
    card: { checked: 'How your team works', reads: 'Written down' },
    what: 'An agent can\'t follow rules that live only in your team\'s heads. So you write down how the repository works, in one short file that the agent reads at the start of every task.',
    kit: { before: 'The kit\'s ', code: 'agent-context', after: ' skill drafts the file from your repository and your answers, and waits for your yes.' },
  },
  {
    id: 'cross-check',
    kind: 'stage',
    number: 2,
    name: 'Cross-Check',
    title: 'Cross-check every change',
    href: '/cross-check',
    state: skillState('verify-changes'),
    card: { checked: 'Every change', reads: 'Read by someone else' },
    what: 'An agent will tell you its change works, and you shouldn\'t have to take its word. Your automated checks run on every change, and someone who didn\'t write it reviews it before it merges.',
    kit: { before: 'The kit\'s ', code: 'verify-changes', after: ' skill runs that review and lists what a person still has to look at.' },
  },
  {
    id: 'go-no-go',
    kind: 'stage',
    number: 3,
    name: 'Go/No-Go',
    title: 'Get a go or no-go on a risky change',
    href: '/go-no-go',
    state: skillState('specify-changes'),
    card: { checked: 'A risky change', reads: 'Agreed before code' },
    what: 'Some changes are costly to get wrong: an API that others call, stored data, a dependency, security. For those the agent writes a short specification and waits for your yes before any code. A small change skips all of this.',
    kit: { before: 'The kit\'s ', code: 'specify-changes', after: ' skill sets this up and writes each specification with you.' },
  },
  {
    id: 'sops',
    kind: 'stage',
    number: 4,
    name: 'SOPs',
    title: 'Write a routine job down as an SOP',
    href: '/sops',
    state: skillState('share-skills'),
    card: { checked: 'A job you repeat', reads: 'Written once' },
    what: 'When your team keeps explaining the same job to its agent, such as a release or a new endpoint, you write the steps down once as a skill. Other teams can then take the skill from you.',
    kit: { before: 'The kit\'s ', code: 'share-skills', after: ' skill writes the skill with you and tests it in a new session.' },
  },
];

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
  { path: '/preflight', name: 'Preflight your repository', stop: 'preflight' },
  { path: '/briefing', name: 'Brief your agent', stop: 'briefing' },
  { path: '/cross-check', name: 'Cross-check every change', stop: 'cross-check' },
  { path: '/go-no-go', name: 'Get a go or no-go on a risky change', stop: 'go-no-go' },
  { path: '/sops', name: 'Write a routine job down as an SOP', stop: 'sops' },
  { path: '/minimum', name: 'Is your project on AI Coder?', aside: true },
] as const;

/**
 * The start-here criteria, split between the two stages that cover them: the ones you set up
 * (stage 1) and the ones that guard a change (stage 2). The titles come from the criteria table; a
 * test fails if the table's start-here list and this split stop matching.
 */
export const startHereByStage = {
  briefing: ['agents_md', 'one_command_setup', 'tests_runnable'],
  'cross-check': ['ci_checks_on_change', 'independent_review', 'secrets_kept_out', 'agent_sandboxing'],
} as const;

export const kitUrl = 'https://github.com/mssfoobar/ai-coder';
