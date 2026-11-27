// Wraps the stock page layout: on a narrow screen the stairs run as a strip above the page.
// The home page shows the stairs whole, so it has no strip.
import React from 'react';
import Layout from '@theme-original/DocItem/Layout';
import type LayoutType from '@theme/DocItem/Layout';
import type { WrapperProps } from '@docusaurus/types';
import { useDocsSidebar } from '@docusaurus/plugin-content-docs/client';
import { Strip } from '../../../components/Wayfinding';

type Props = WrapperProps<typeof LayoutType>;

export default function LayoutWrapper(props: Props) {
  const sidebar = useDocsSidebar();
  return (
    <>
      {sidebar && <Strip />}
      <Layout {...props} />
    </>
  );
}
