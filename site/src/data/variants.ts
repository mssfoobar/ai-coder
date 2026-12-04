// A design exploration (AOH-10738, Dec 2026): three ways to name and draw the method, built
// beside the site as it is. `SITE_VARIANT` picks one at build time; with none set, the site
// builds exactly as before. This file and everything that reads it leave when Dois has chosen.
export type Variant = 'current' | 'day-one' | 'four-rs' | 'preflight';

const asked = process.env.SITE_VARIANT;
export const variant: Variant =
  asked === 'day-one' || asked === 'four-rs' || asked === 'preflight' ? asked : 'current';

type Id = 'assess' | 'set-up' | 'check' | 'specify' | 'share';

export interface Words {
  /** The stage's name: the header, the rail, the strip, the picture. */
  name: string;
  /** The page title, or the words of the home page's link where the stop has no page of its own. */
  title: string;
  /** One short line the picture carries for this stop. */
  line: string;
  /** Preflight only: the checklist's response to the line. */
  response?: string;
}

export const words: Record<Exclude<Variant, 'current'>, Record<Id, Words>> = {
  // Every task is the agent's first day. The names are office words a team already uses.
  'day-one': {
    assess: { name: 'Take Stock', title: 'Take stock of your repository', line: 'Guesses your rules, then says it all went fine.' },
    'set-up': { name: 'House Rules', title: 'Write your house rules down', line: 'Reads your house rules before it starts.' },
    check: { name: 'Second Opinion', title: 'Get a second opinion on every change', line: 'Someone else reads its work before it merges.' },
    specify: { name: 'Risky Changes', title: 'Agree a risky change before the code', line: 'Asks for your yes before a risky change.' },
    share: { name: 'Repeat Jobs', title: 'Write a repeat job down once', line: 'Follows your steps for a job you repeat.' },
  },
  // Four words that start alike, on a line chart: what the agent remembers stays flat.
  'four-rs': {
    assess: { name: 'Take Stock', title: 'Take stock of your repository', line: 'A to-do list' },
    'set-up': { name: 'Rules', title: 'Write your rules down', line: 'Your rules' },
    check: { name: 'Review', title: 'Review every change before it merges', line: 'A second reader' },
    specify: { name: 'Risk', title: 'Agree a risky change before the code', line: 'Your yes before a risky change' },
    share: { name: 'Reuse', title: 'Write a job down once and reuse it', line: 'The steps of a job you repeat' },
  },
  // The method as a flight crew's checklist card: what is checked, and what it must read.
  preflight: {
    assess: { name: 'Preflight', title: 'Preflight your repository', line: 'Repository', response: 'Read, nothing changed' },
    'set-up': { name: 'Briefing', title: 'Brief your agent', line: 'How your team works', response: 'Written down' },
    check: { name: 'Cross-Check', title: 'Cross-check every change', line: 'Every change', response: 'Read by someone else' },
    specify: { name: 'Go/No-Go', title: 'Get a go or no-go on a risky change', line: 'A risky change', response: 'Agreed before code' },
    share: { name: 'SOPs', title: 'Write a routine job down as an SOP', line: 'A job you repeat', response: 'Written once' },
  },
};

/** The sentence over the picture, and the one under it, for each way. */
export const idea: Record<Exclude<Variant, 'current'>, { head: string; say: string }> = {
  'day-one': {
    head: 'Every task is your agent’s first day',
    say: 'An agent starts each task knowing nothing about your team, and you can’t give it a second day. Each stage makes the first one go better.',
  },
  'four-rs': {
    head: 'Your agent starts from zero every time. Your repository doesn’t have to.',
    say: 'What an agent remembers from its last task stays flat. What rises is what your repository tells it, and each stage adds to that.',
  },
  preflight: {
    head: 'Aircrew don’t fly on trust. They fly on a checklist that fits on a card.',
    say: 'This one has five lines. Each names something to check before an agent works in your repository, and what it has to read.',
  },
};
