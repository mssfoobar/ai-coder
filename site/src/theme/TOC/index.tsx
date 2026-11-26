// The stock contents list, with its label. The class Docusaurus passes (theme-doc-toc-desktop)
// goes on the whole block, label included, so hiding it hides the label too.
import React from 'react';
import clsx from 'clsx';
import TOC from '@theme-original/TOC';
import type TOCType from '@theme/TOC';
import type { WrapperProps } from '@docusaurus/types';

type Props = WrapperProps<typeof TOCType>;

export default function TOCWrapper({ className, ...props }: Props) {
  return (
    <nav className={clsx('toc', className)} aria-label="On this page">
      <p className="toc-title">On this page</p>
      <TOC {...props} />
    </nav>
  );
}
