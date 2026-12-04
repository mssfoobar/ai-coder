// The explainers: small flow pictures, each beside the words that explain it. They are drawn here
// as inline SVG, in the site's own colours and faces, so they follow the theme and ask no other
// host for anything. Each is 340 units wide and is shown 20rem wide, which is 340px at the site's
// own text size: it reads on a phone as it stands, and on a wide screen its caption sits beside
// it. Its text is sized in the drawing's units, so it grows with the drawing when a reader's
// browser uses larger text.
//
// Text in SVG does not wrap, so every line is written out. Keep a name to about 26 characters a
// line and a sublabel to about 36 (fewer beside a stage's mark); tests/explain.test.mjs checks it.
import React, { type ReactNode } from 'react';
import { Runs } from './Facts';
import facts from '../data/kit-facts.json';

const W = 340; // the drawing's width
const MAIN = 264; // the main column of boxes
const SIDE = 312; // where a path that skips steps runs, right of the boxes
const GAP = 30; // between one box and the next
const NAME = 19; // a name's line height
const SUB = 17; // a sublabel's line height
const PAD = 13; // inside a box, above and below

interface Step {
  id: string;
  /** step: something the agent or a tool does. you: a person decides. ask: a question with two ways out. out: where it ends. stop: where it is refused. */
  kind: 'step' | 'you' | 'ask' | 'out' | 'stop';
  name: string[];
  sub?: string[];
  /** The stage of the method that adds this step: drawn as that stage's mark. */
  stage?: 1 | 2 | 3 | 4;
  /** A heading drawn above the step: the lane it opens. */
  lane?: string;
  /** No arrow from this step to the next one in the list. */
  ends?: boolean;
  /** One of a set, not a sequence: no arrow to the next step, which stands close below. */
  set?: boolean;
}

interface Skip {
  from: string;
  to: string;
  /** The word on the way out of the question, and on the way down from it. */
  label: string;
  down: string;
}

interface Laid extends Step {
  y: number;
  h: number;
}

const DIAMOND = 104;

function layOut(steps: Step[]): { laid: Laid[]; height: number } {
  let y = 0;
  const laid = steps.map((step, i) => {
    if (step.lane) y += 30;
    const h = step.kind === 'ask' ? DIAMOND : PAD * 2 + step.name.length * NAME + (step.sub ? 3 + step.sub.length * SUB : 0);
    const at = { ...step, y, h };
    // After a step that ends the flow, the next one stands a little apart: it is another ending.
    // A set's boxes stand close together; the last one keeps the usual gap before a new lane opens.
    const closes = step.set && steps[i + 1]?.lane;
    y += h + (step.set && !closes ? 8 : GAP + (step.ends ? 18 : 0));
    return at;
  });
  return { laid, height: y - GAP + 1 };
}

function Box({ step }: { step: Laid }) {
  const textX = step.stage ? 46 : 14;
  if (step.kind === 'ask') {
    const mid = step.y + step.h / 2;
    const first = mid - ((step.name.length - 1) * NAME) / 2 + 5;
    return (
      <g>
        <polygon className="ex-ask" points={`${MAIN / 2},${step.y} ${MAIN},${mid} ${MAIN / 2},${step.y + step.h} 0,${mid}`} />
        {step.name.map((line, i) => (
          <text key={line} className="ex-name" x={MAIN / 2} y={first + i * NAME} textAnchor="middle">
            {line}
          </text>
        ))}
      </g>
    );
  }
  return (
    <g>
      <rect className={`ex-box ex-box--${step.kind}`} x={0} y={step.y} width={MAIN} height={step.h} />
      {step.stage && (
        <>
          <rect className="ex-mark" x={12} y={step.y + PAD - 2} width={24} height={24} />
          <text className="ex-mark-n" x={24} y={step.y + PAD + 15} textAnchor="middle">
            {step.stage}
          </text>
        </>
      )}
      {step.name.map((line, i) => (
        <text key={line} className="ex-name" x={textX} y={step.y + PAD + 14 + i * NAME}>
          {line}
        </text>
      ))}
      {step.sub?.map((line, i) => (
        <text key={line} className="ex-sub" x={textX} y={step.y + PAD + step.name.length * NAME + 15 + i * SUB}>
          {line}
        </text>
      ))}
    </g>
  );
}

/** A word beside a line, on a patch of paper so that the line never runs through it. */
function Word({ x, y, children, anchor = 'start' }: { x: number; y: number; children: string; anchor?: 'start' | 'end' }) {
  const width = children.length * 7.4 + 8;
  return (
    <g>
      <rect className="ex-paper" x={anchor === 'end' ? x - width + 4 : x - 4} y={y - 12} width={width} height={17} />
      <text className="ex-word" x={x} y={y} textAnchor={anchor}>
        {children}
      </text>
    </g>
  );
}

/** A flow drawn top to bottom: one column of steps, and at most one path that skips some. */
function Flow({ id, title, desc, steps, skip }: { id: string; title: string; desc: string; steps: Step[]; skip?: Skip }) {
  const { laid, height } = layOut(steps);
  const at = (stepId: string) => {
    const found = laid.find((s) => s.id === stepId);
    if (!found) throw new Error(`Flow ${id}: no step "${stepId}"`);
    return found;
  };
  const from = skip && at(skip.from);
  const to = skip && at(skip.to);
  return (
    <svg className="ex-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
      <title id={`${id}-title`}>{title}</title>
      <desc id={`${id}-desc`}>{desc}</desc>
      <defs>
        {/* The site's one arrow: an open head with square caps */}
        <marker id={`${id}-arrow`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto" markerUnits="userSpaceOnUse">
          <path className="ex-head" d="M2.5 1 L8 5 L2.5 9" />
        </marker>
      </defs>
      {/* Lines first, so that a box always sits over a line's end */}
      {laid.slice(0, -1).map((step, i) =>
        step.ends || step.set ? null : (
          <line key={step.id} className="ex-line" x1={MAIN / 2} y1={step.y + step.h} x2={MAIN / 2} y2={laid[i + 1].y - 1} markerEnd={`url(#${id}-arrow)`} />
        ),
      )}
      {from && to && (
        <path
          className="ex-line"
          d={`M${MAIN},${from.y + from.h / 2} H${SIDE} V${to.y + to.h / 2} H${MAIN + 1}`}
          markerEnd={`url(#${id}-arrow)`}
        />
      )}
      {laid.map((step) => (
        <g key={step.id}>
          {step.lane && (
            <>
              {/* A lane that opens the drawing needs no rule above it */}
              {step.y > 30 && <line className="ex-rule" x1={0} y1={step.y - 30} x2={W} y2={step.y - 30} />}
              <text className="ex-lane" x={0} y={step.y - 9}>
                {step.lane}
              </text>
            </>
          )}
          <Box step={step} />
        </g>
      ))}
      {skip && from && (
        <>
          <Word x={MAIN + 8} y={from.y + from.h / 2 - 10}>
            {skip.label}
          </Word>
          <Word x={MAIN / 2 + 10} y={from.y + from.h + 19}>
            {skip.down}
          </Word>
        </>
      )}
    </svg>
  );
}

/** A picture and, beside it, what it shows: the key to its marks and a caption in plain words. */
function Explainer({ children, caption, marks }: { children: ReactNode; caption: ReactNode; marks: ('stage' | 'you' | 'stop')[] }) {
  return (
    <figure className="explain">
      <div className="explain-picture">{children}</div>
      <figcaption>
        {marks.length > 0 && (
          <ul className="explain-key" aria-label="How to read the picture">
            {marks.includes('stage') && (
              <li>
                <span className="mark mark--solid" aria-hidden="true">
                  1
                </span>
                The number of the stage this step comes from
              </li>
            )}
            {marks.includes('you') && (
              <li>
                <span className="explain-chip explain-chip--you" aria-hidden="true">
                  Aa
                </span>
                A person decides
              </li>
            )}
            {marks.includes('stop') && (
              <li>
                <span className="explain-chip explain-chip--stop" aria-hidden="true" />
                It stops here
              </li>
            )}
          </ul>
        )}
        {caption}
      </figcaption>
    </figure>
  );
}

/** A change from request to merge, once all four stages are in place. */
export function ChangeFlow() {
  return (
    <Explainer
      marks={['stage', 'you']}
      caption={
        <>
          <p>
            A person decides at the tinted steps: you, or whoever your team names. Everything between them is the
            agent's work, or a check that someone other than its author makes. That includes the question near the top:
            the agent judges for itself whether a change touches what others depend on. The review starts when you ask
            for it.
          </p>
          <p>
            In our test runs it took the longer path for a risky change, with a specification, in{' '}
            <Runs of="specify.spec.after" /> runs, and it kept a plain bug fix on the short path in{' '}
            <Runs of="specify.noSpec.after" />.
          </p>
        </>
      }>
      <Flow
        id="change-flow"
        title="A change, from your request to the merge"
        desc="You ask for a change. If it touches what others depend on, the agent first writes a short specification and you read it and say yes. Then the agent builds the change by the rules in your AGENTS.md, reviewers that did not write it read it when you ask, your checks run in CI on every push, and your team merges it."
        skip={{ from: 'risky', to: 'write', label: 'No', down: 'Yes' }}
        steps={[
          { id: 'ask', kind: 'you', name: ['You ask for a change'], sub: ['in your own words, as you do now'] },
          { id: 'risky', kind: 'ask', name: ['Does it touch what', 'others depend on?'] },
          {
            id: 'spec',
            kind: 'step',
            stage: 3,
            name: ['The agent writes a short', 'specification'],
            sub: ['what will change, with examples;', 'no code yet'],
          },
          { id: 'yes', kind: 'you', name: ['You read it and say yes'], sub: ["or say what's wrong, and the agent", 'changes the specification first'] },
          {
            id: 'write',
            kind: 'step',
            stage: 1,
            name: ['The agent builds it'],
            sub: ['by the rules in your AGENTS.md'],
          },
          {
            id: 'review',
            kind: 'step',
            stage: 2,
            name: ['Other reviewers read it'],
            sub: ['none of them wrote the change;', 'the agent fixes real findings'],
          },
          { id: 'ci', kind: 'step', stage: 2, name: ['Your checks run in CI'], sub: ['on every push, whatever the', 'agent ran itself'] },
          { id: 'merge', kind: 'you', name: ['Your team merges it'], sub: ['who may merge is your rule,', "not the kit's"] },
        ]}
      />
    </Explainer>
  );
}

/** A skill, from the team that writes it to a team that takes it. */
export function ShareFlow() {
  return (
    <Explainer
      marks={['you', 'stop']}
      caption={
        <>
          <p>
            How a skill gets from your team to another. A pack is the file in each repository that lists the skills a
            team offers and the ones it takes. The other team's entry names one commit of yours, so it gets the files
            as they were at that commit and nothing newer until it chooses to.
          </p>
          <p>
            The install checks the skill before it writes anything. A file that changed after a person reviewed it, or
            a scanner finding that nobody has reviewed, stops it.
          </p>
        </>
      }>
      <Flow
        id="share-flow"
        title="A skill, from your team to another team"
        desc="Your team: you describe the job to the agent, the agent writes the skill and tests it in a new session, lists it in your pack, and your team merges the change. Another team: it adds an entry to its own pack that names your merge commit, and installs. The install checks the skill: if, among other checks, no reviewed file has changed and the scan has no finding that nobody reviewed, the skill lands in that team's skills folder; if not, the install stops and nothing is written."
        skip={{ from: 'clean', to: 'refused', label: 'No', down: 'Yes' }}
        steps={[
          { id: 'tell', kind: 'you', lane: 'Your team', name: ['You describe the job'], sub: ['its steps, and the rules that', 'agents forget'] },
          { id: 'write', kind: 'step', name: ['The agent writes the skill'], sub: ['and tests it in a new session'] },
          { id: 'pack', kind: 'step', name: ['The agent lists the skill'], sub: ['in your pack, agents/pack.json'] },
          { id: 'merge', kind: 'you', name: ['Your team merges the change'] },
          {
            id: 'uses',
            kind: 'you',
            lane: 'Another team',
            name: ['It adds a pack entry'],
            sub: ['in its own pack, naming your', 'merge commit'],
          },
          { id: 'install', kind: 'step', name: ['It runs the install'], sub: ['with one aikit command'] },
          { id: 'clean', kind: 'ask', name: ['Does it pass the', "install's checks?"] },
          { id: 'landed', kind: 'out', ends: true, name: ['The skill is installed'], sub: ['in .agents/skills, ready to use'] },
          { id: 'refused', kind: 'stop', name: ['The install stops'], sub: ['and nothing is written'] },
        ]}
      />
    </Explainer>
  );
}

const READS: { when: string; name: string[]; sub: string[]; kind: 'step' | 'out' }[] = [
  { when: 'When a session starts', kind: 'step', name: ['AGENTS.md at the root'], sub: ['the rules for every task'] },
  {
    when: 'When the agent reads a file in a folder',
    kind: 'step',
    name: ["That folder's AGENTS.md"],
    sub: ['extra rules for that folder; it', "must not loosen the root's rules"],
  },
  { when: 'When one kind of job comes up', kind: 'step', name: ['A skill'], sub: ['the steps of that job, loaded only', 'when that job comes up'] },
];

/** What an agent reads, and when: a line down the left for the session, a box at each moment. */
export function ReadsWhen() {
  const LEFT = 26; // where the boxes start, right of the session's line
  let y = 0;
  const rows = READS.map((row) => {
    const top = y + 24;
    const h = PAD * 2 + row.name.length * NAME + 3 + row.sub.length * SUB;
    const laid = { ...row, labelY: y + 13, top, h };
    y = top + h + 26;
    return laid;
  });
  const lineEnd = y - 26;
  const noteTop = y + 6;
  const noteH = PAD * 2 + NAME + 3 + SUB * 2;
  const height = noteTop + noteH + 1;
  return (
    <Explainer
      marks={[]}
      caption={
        <>
          <p>
            What your agent reads, and when. Of your repository's files, only the root one is read on every task,
            which is why it has to stay short. A folder's file and a skill cost the agent little until they are
            needed.
          </p>
          <p>
            The middle row is how Claude Code does it. Codex reads a folder's file only when a session starts in or
            under that folder.
          </p>
          <p>
            A reason that takes a paragraph goes in your documents. Nothing loads those, so the instructions link to
            them.
          </p>
        </>
      }>
      <svg className="ex-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-labelledby="reads-when-title reads-when-desc">
        <title id="reads-when-title">What your agent reads, and when</title>
        <desc id="reads-when-desc">
          When a session starts, the agent reads the AGENTS.md at the root: the rules for every task. When it reads a
          file in a folder, it reads that folder's AGENTS.md, which adds rules and must not loosen the root's. When one
          kind of job comes up, it loads a skill with the steps of that job. Documents that hold the longer reasons
          behind a rule are never loaded on their own; the instructions link to them.
        </desc>
        <line className="ex-line" x1={5} y1={8} x2={5} y2={lineEnd} />
        {rows.map((row) => (
          <g key={row.when}>
            <rect className="ex-tick" x={0} y={row.labelY - 10} width={11} height={11} />
            <text className="ex-lane" x={LEFT} y={row.labelY}>
              {row.when}
            </text>
            <rect className={`ex-box ex-box--${row.kind}`} x={LEFT} y={row.top} width={W - LEFT} height={row.h} />
            {row.name.map((line, i) => (
              <text key={line} className="ex-name" x={LEFT + 14} y={row.top + PAD + 14 + i * NAME}>
                {line}
              </text>
            ))}
            {row.sub.map((line, i) => (
              <text key={line} className="ex-sub" x={LEFT + 14} y={row.top + PAD + row.name.length * NAME + 15 + i * SUB}>
                {line}
              </text>
            ))}
          </g>
        ))}
        <rect className="ex-box ex-box--aside" x={LEFT} y={noteTop} width={W - LEFT} height={noteH} />
        <text className="ex-name" x={LEFT + 14} y={noteTop + PAD + 14}>
          Your documents
        </text>
        <text className="ex-sub" x={LEFT + 14} y={noteTop + PAD + NAME + 15}>
          the longer reasons behind a rule;
        </text>
        <text className="ex-sub" x={LEFT + 14} y={noteTop + PAD + NAME + 15 + SUB}>
          never loaded on their own
        </text>
      </svg>
    </Explainer>
  );
}

/** What aikit init writes, and what its AGENTS.md then asks of the agent on each change. */
export function InitFlow() {
  // The size limit comes from the check script itself, through kit-facts.
  const limit = facts.init.sizeLimit;
  return (
    <Explainer
      marks={['you']}
      caption={
        <>
          <p>
            The first three boxes are files in the repository's first commit. The rest is what <code>AGENTS.md</code>{' '}
            asks the agent to do on each change, and the list below says how often it did.
          </p>
          <p>
            Two steps have no numbers on this page. How often the agent asked first is on{' '}
            <a href="/briefing#ask-first">Briefing</a>, and none of our test runs grades the review yet.
          </p>
        </>
      }>
      <Flow
        id="init-flow"
        title="What aikit init writes, and what the agent is asked to do"
        desc={`aikit init writes three kinds of file in one commit: the rules for the agent (AGENTS.md, CLAUDE.md and .claude/settings.json, which keeps .env files out of the agent's reach), one check command, ./check, which refuses any file over ${limit} and which CI runs, and the pull-request and work-item templates with the kit's skills and OpenSpec. Then, on each change, AGENTS.md asks the agent to do this: if the change touches what others depend on, it writes a specification instead of code and asks, and a person approves it or says what's wrong first; either way it works on a branch, writes the test first, and adds the test to ./check and runs it before every commit; and a person merges after someone who didn't write the change reviews it.`}
        skip={{ from: 'touch', to: 'branch', label: 'No', down: 'Yes' }}
        steps={[
          { id: 'rules', kind: 'out', set: true, lane: 'What aikit init writes', name: ['Rules for the agent'], sub: ['AGENTS.md, CLAUDE.md and', '.claude/settings.json'] },
          { id: 'check', kind: 'out', set: true, name: ['One check command'], sub: [`./check: no file over ${limit};`, 'CI runs it on GitHub'] },
          { id: 'kit', kind: 'out', set: true, name: ['Templates and skills'], sub: ['pull request and work item;', "the kit's skills and OpenSpec"] },
          { id: 'touch', kind: 'ask', lane: 'Then AGENTS.md asks the agent to', name: ['Does it touch what', 'others depend on?'] },
          { id: 'spec', kind: 'step', name: ['Write a specification'], sub: ['instead of code, and ask'] },
          { id: 'approve', kind: 'you', name: ['A person approves it'], sub: ["or says what's wrong first"] },
          { id: 'branch', kind: 'step', name: ['Work on a branch'], sub: ['not straight onto main'] },
          { id: 'test', kind: 'step', name: ['Write the test first'], sub: ['a test that fails without', 'the change'] },
          { id: 'run', kind: 'step', name: ['Add it to ./check, run it'], sub: ['before every commit'] },
          { id: 'merge', kind: 'you', name: ['A person merges'], sub: ["after a review by someone who", "didn't write the change"] },
        ]}
      />
    </Explainer>
  );
}
