// The design exploration's own parts (AOH-10738, Dec 2026): the home picture drawn three other
// ways, and the few words a page needs to follow a variant's names. With no variant set, every
// part here gives back what the site already shows. See src/data/variants.ts.
import React from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import clsx from 'clsx';
import { stops, stateWords, type Stop } from '../data/stages';
import { idea, variant } from '../data/variants';
import { Mark, StageWords, Stairs, stopClasses } from './Marks';

const stopOf = (id: Stop['id']) => stops.find((s) => s.id === id)!;
const stages = stops.filter((s) => s.kind === 'stage');

/** A stop's name, as this build names it. */
export function N({ id }: { id: Stop['id'] }) {
  return <>{stopOf(id).name}</>;
}

/** A stop's page title, or its link words where it has no page. */
export function T({ id }: { id: Stop['id'] }) {
  const stop = stopOf(id);
  return <>{stop.title ?? stop.linkText}</>;
}

/** A variant's title for the page being read, above the page's own, which the stylesheet hides. */
export function VariantTitle() {
  const path = useLocation().pathname.replace(/\/$/, '') || '/';
  const stop = stops.find((s) => s.href === path);
  if (variant === 'current' || !stop?.title) return null;
  return <h1 className="variant-title">{stop.title}</h1>;
}

const ArrowHead = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 14 20" aria-hidden="true">
    <path d="M0 0l14 10L0 20z" />
  </svg>
);

/** The sentence that says what the picture means. It stands beside the opening, over the picture. */
function Idea() {
  if (variant === 'current') return null;
  return (
    <div className={clsx('idea', `idea--${variant}`)}>
      <h2 id="method">{idea[variant].head}</h2>
      <p>{idea[variant].say}</p>
      {variant === 'four-rs' && (
        <ul className="lines-key" aria-label="How to read the two lines">
          <li>
            <span className="line-key line-key--repo" aria-hidden="true" />
            What your repository tells the agent
          </li>
          <li>
            <span className="line-key line-key--agent" aria-hidden="true" />
            What the agent remembers from its last task
          </li>
        </ul>
      )}
    </div>
  );
}

function Detail({ stop, children }: { stop: Stop; children?: React.ReactNode }) {
  return (
    <div className="step-detail">
      {children}
      <p>{stop.what}</p>
      <p className="step-kit">
        {stop.kit.before}
        {stop.kit.code && <code>{stop.kit.code}</code>}
        {stop.kit.after}
      </p>
      {stop.href && (stop.linkText ?? stop.title) && (
        <p className="step-link">
          <Link to={stop.href}>{stop.linkText ?? stop.title}</Link>
        </p>
      )}
    </div>
  );
}

const stateLine = (stop: Stop) => (stop.number ? `Stage ${stop.number}, ${stateWords[stop.state].toLowerCase()}` : stateWords[stop.state]);

function Head({ stop }: { stop: Stop }) {
  return (
    <>
      <h3>{stop.name}</h3>
      <span className="state">{stateLine(stop)}</span>
    </>
  );
}

function Index() {
  return (
    <nav className="climb-index" aria-label="The method at a glance">
      <Stairs />
      <ol>
        {stops.map((stop) => (
          <li key={stop.id} className={stopClasses(stop)}>
            <a href={`#${stop.id}`}>
              <StageWords stop={stop} />
              {stop.name}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Day one: five pages of a desk calendar that all say "Day 1". The first is the day your agent
 * has now. Each stage's page keeps the lines before it and adds its own, so the pages grow.
 */
function DayOne() {
  return (
    <>
      <Idea />
      <Index />
      <ol className="map map--days">
        {stops.map((stop) => {
          const lines = stop.kind === 'assessment' ? [stop] : stages.filter((s) => s.number! <= stop.number!);
          return (
            <li key={stop.id} id={stop.id} className={`step ${stopClasses(stop)}`}>
              <div className="step-top">
                <Head stop={stop} />
                <div className={clsx('day', stop.kind === 'assessment' && 'day--now')}>
                  <p className="day-head">
                    Day 1{stop.kind === 'assessment' && <span>, as it goes now</span>}
                  </p>
                  <ul>
                    {lines.map((s) => (
                      <li key={s.id} className={clsx(s.id === stop.id && 'is-new')} aria-hidden={s.id === stop.id ? undefined : true}>
                        {s.line}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <Detail stop={stop} />
            </li>
          );
        })}
      </ol>
    </>
  );
}

/**
 * Four Rs: a line chart. The ground line is what the agent remembers from its last task, and it
 * stays flat. The red line is what the repository tells it, and it steps up once at each stage.
 */
function FourRs() {
  return (
    <>
      <Idea />
      <Index />
      <ol className="map map--lines">
        {stops.map((stop) => (
          <li key={stop.id} id={stop.id} className={`step ${stopClasses(stop)}`}>
            <div className="step-top">
              <Head stop={stop} />
              <div className="rise">
                <Mark stop={stop} />
                <span className="rise-adds">{stop.line}</span>
                {stop.id === 'share' && <ArrowHead className="arrow-head arrow-head--repo" />}
                {stop.id === 'share' && (
                  <span className="line-label" aria-hidden="true">
                    What the agent remembers stays down here
                  </span>
                )}
              </div>
            </div>
            <Detail stop={stop}>{stop.id === 'share' && <ArrowHead className="arrow-head arrow-head--agent" />}</Detail>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Preflight: one checklist card. Each line names what is checked and what it has to read. */
function Preflight() {
  return (
    <>
      <div className="card-side">
        <Idea />
        <div className="checklist-card">
          <p className="checklist-title">Before an agent works here</p>
          <ol className="checklist">
          {stops.map((stop) => (
            <li key={stop.id} className={stopClasses(stop)}>
              <Mark stop={stop} />
              <a className="checklist-name" href={`#${stop.id}`}>
                <StageWords stop={stop} />
                {stop.name}
              </a>
              <span className="checklist-line">
                <span>{stop.line}</span>
                <i aria-hidden="true" />
                <strong>{stop.response}</strong>
              </span>
            </li>
          ))}
          </ol>
        </div>
      </div>
      <ol className="map map--card">
        {stops.map((stop) => (
          <li key={stop.id} id={stop.id} className={`step ${stopClasses(stop)}`}>
            <div className="step-top">
              <Mark stop={stop} />
              <Head stop={stop} />
            </div>
            <Detail stop={stop} />
          </li>
        ))}
      </ol>
    </>
  );
}

/** The home picture in the variant this build was made for; nothing when there is none. */
export function VariantClimb() {
  if (variant === 'day-one') return <DayOne />;
  if (variant === 'four-rs') return <FourRs />;
  if (variant === 'preflight') return <Preflight />;
  return null;
}
