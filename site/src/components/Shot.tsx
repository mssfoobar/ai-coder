// A picture of a real screen: the report in a browser, or the agent in a terminal. The list of
// pictures, with what each shows, is src/data/shots.ts. A picture opens at full size when chosen,
// so a reader on a narrow screen can still read it.
import React from 'react';
import clsx from 'clsx';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { shots, type ShotName } from '../data/shots';

function Frame({ file, name, theme }: { file: string; name: ShotName; theme?: 'light' | 'dark' }) {
  const shot = shots[name];
  const src = useBaseUrl(`/img/shots/${file}.webp`);
  return (
    <a className={clsx('shot-frame', theme && `only-${theme}`)} href={src}>
      <img src={src} alt={shot.alt} width={shot.width / 2} height={shot.height / 2} loading="lazy" decoding="async" />
    </a>
  );
}

export default function Shot({ name }: { name: ShotName }) {
  const shot = shots[name];
  return (
    <figure className={clsx('shot', `shot--${shot.kind}`)}>
      {shot.kind === 'report' ? (
        <>
          {/* The real report has a light and a dark look. The stylesheet shows the file that matches the site's theme. */}
          <Frame file={`${name}-light`} name={name} theme="light" />
          <Frame file={`${name}-dark`} name={name} theme="dark" />
        </>
      ) : (
        <Frame file={name} name={name} />
      )}
      <figcaption>
        {shot.caption}
        {/* Shown on a narrow screen only, where the picture is too small to read as it stands. */}
        <span className="shot-hint"> Open the picture to see it at full size.</span>
      </figcaption>
    </figure>
  );
}
