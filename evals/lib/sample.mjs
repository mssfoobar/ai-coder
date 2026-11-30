// A sample is a list of commits, each a folder of the files it adds or
// replaces. Built with a fixed author, dates and config, it gives the same
// commit ids everywhere; `head` in sample.json pins the last one.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git } from './git.mjs';

export function loadSample(dir) {
  const sample = JSON.parse(readFileSync(join(dir, 'sample.json'), 'utf8'));
  return { ...sample, dir };
}

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();
}

/**
 * Build the sample's history into `dest` (a folder that must not exist yet)
 * and return its head commit. Throws when the head is not the pinned one,
 * unless `pinned` is false (used only to print the id for sample.json).
 */
export function buildSample(sample, dest, { pinned = true } = {}) {
  if (existsSync(dest)) throw new Error(`${dest} exists; a sample is built into a new folder`);
  mkdirSync(dest, { recursive: true });
  git(dest, ['init', '-q', '-b', sample.branch]);
  for (const c of sample.commits) {
    const src = join(sample.dir, c.dir);
    for (const f of filesUnder(src)) {
      mkdirSync(join(dest, dirname(f)), { recursive: true });
      cpSync(join(src, f), join(dest, f));
    }
    git(dest, ['add', '-A']);
    const who = { GIT_AUTHOR_NAME: sample.author.name, GIT_AUTHOR_EMAIL: sample.author.email, GIT_COMMITTER_NAME: sample.author.name, GIT_COMMITTER_EMAIL: sample.author.email, GIT_AUTHOR_DATE: c.date, GIT_COMMITTER_DATE: c.date };
    git(dest, ['-c', 'commit.gpgsign=false', '-c', 'core.fileMode=false', 'commit', '-q', '--no-verify', '-m', c.message], who);
  }
  const head = git(dest, ['rev-parse', 'HEAD']);
  if (pinned && head !== sample.head) throw new Error(`sample ${sample.name} built ${head}, but sample.json pins ${sample.head}`);
  return head;
}
