// The home page's opening tells a team which to use (D497): a system the team already has adopts
// AI Coder; a team starts a new system on AGIL Ops Hub, whose documentation the page links to.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { build, read, requireBuild } from './build.mjs';

before(requireBuild);

const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ').trim();

function lede() {
  const html = read(join(build, 'index.html'));
  const match = /<div class="lede">([\s\S]*?)<\/div>/.exec(html);
  assert.ok(match, 'the home page has no lede');
  return match[1];
}

test('the home page opening says to use AI Coder on an existing system and start a new one on AGIL Ops Hub', () => {
  const words = text(lede());
  assert.match(words, /AI Coder is a method and a kit for fixing both on a system you already have\./);
  assert.match(words, /If you're starting a new system, start it on AGIL Ops Hub instead\./);
});

test('a third sentence sends someone trying an idea, with no stack chosen, to the page for a new repository', () => {
  const words = text(lede());
  assert.match(words, /If you only want to try an idea and haven't chosen a stack, start an empty repository with the kit already set up\./);
  const links = [...lede().matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    .filter((m) => text(m[2]) === 'start an empty repository with the kit already set up')
    .map((m) => /href="([^"]*)"/.exec(m[1])?.[1]);
  assert.deepEqual(links, ['/new']);
});

test('the opening links "AGIL Ops Hub" to its documentation', () => {
  const links = [...lede().matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    .filter((m) => text(m[2]) === 'AGIL Ops Hub')
    .map((m) => /href="([^"]*)"/.exec(m[1])?.[1]);
  assert.deepEqual(links, ['https://docs.agilopshub.com/']);
});
