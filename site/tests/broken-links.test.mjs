// The build is the test: Docusaurus fails it on a broken link or anchor, but only while
// these settings say `throw`. This file keeps them there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { site } from './build.mjs';

// Node 22.18 and later strip the types from a .ts file on import.
const { default: config } = await import(join(site, 'docusaurus.config.ts'));

test('a broken internal link fails the build', () => {
  assert.equal(config.onBrokenLinks, 'throw');
});

test('a broken anchor fails the build', () => {
  assert.equal(config.onBrokenAnchors, 'throw');
});

test('a broken Markdown link or image fails the build', () => {
  assert.equal(config.markdown?.hooks?.onBrokenMarkdownLinks, 'throw');
  assert.equal(config.markdown?.hooks?.onBrokenMarkdownImages, 'throw');
});
