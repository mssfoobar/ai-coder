// Wraps the stock page content: a page that is a stage, or the assessment, opens with that
// one's mark, drawn as it is on the stairs.
import React from 'react';
import Content from '@theme-original/DocItem/Content';
import type ContentType from '@theme/DocItem/Content';
import type { WrapperProps } from '@docusaurus/types';
import { PageMark } from '../../../components/Wayfinding';
import { VariantTitle } from '../../../components/Variant';

type Props = WrapperProps<typeof ContentType>;

export default function ContentWrapper(props: Props) {
  return (
    <>
      <PageMark />
      <VariantTitle />
      <Content {...props} />
    </>
  );
}
