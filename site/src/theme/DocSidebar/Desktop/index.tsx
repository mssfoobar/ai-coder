// Replaces the stock sidebar on wide screens with the line: the rail.
// The phone menu keeps the stock sidebar (DocSidebar/Mobile), styled in custom.css.
import React from 'react';
import { Rail } from '../../../components/Route';

export default function DocSidebarDesktop() {
  return <Rail />;
}
