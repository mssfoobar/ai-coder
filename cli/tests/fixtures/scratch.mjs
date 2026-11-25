// Scratch folders and scratch git repositories for the tests. Each folder is
// removed when its test ends.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function scratch(t, prefix = 'aikit-') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// git with no user or system config, so a developer's settings cannot change a result.
export const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' }).trim();
}

export function writeFiles(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

export function skillMd(name, body = '# body\n') {
  return `---\nname: ${name}\ndescription: The ${name} test skill.\n---\n\n${body}`;
}

// A repository on disk that serves as a skill source. Returns its file:// address
// and a function that commits more files and returns the new commit id.
export function sourceRepo(t, files, prefix = 'src-') {
  const dir = scratch(t, prefix);
  git(dir, 'init', '-q', '-b', 'trunk');
  const commit = (more, message = 'change') => {
    writeFiles(dir, more);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', message);
    return git(dir, 'rev-parse', 'HEAD');
  };
  const first = commit(files, 'first');
  return { dir, url: `file://${dir}`, first, commit };
}
