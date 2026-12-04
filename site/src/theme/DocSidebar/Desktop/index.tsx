// Replaces the stock sidebar on wide screens with the rail: the assessment and the stages.
// The phone menu keeps the stock sidebar (DocSidebar/Mobile), styled in custom.css.
import React from 'react';
import { Rail } from '../../../components/Wayfinding';

export default function DocSidebarDesktop() {
  return <Rail />;
}
