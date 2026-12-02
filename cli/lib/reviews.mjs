// A reviewed accepted hit or partial file covers the file's bytes as reviewed,
// recorded as `fileHash`. A later change to the file needs a new review: the
// bundler refuses an entry whose file no longer has that hash, and
// `aikit skills reviews` lists each entry's state so a reviewer can refresh the
// hash after re-reading the file. Nothing here writes a pack.
import { fetchAtPin } from './fetch.mjs';
import { fileHashes, skillFiles } from './hash.mjs';
import { resolvePack } from './resolve.mjs';
import { NAME } from './name.mjs';

// Every review a skill entry holds, with the file's current hash and its state:
// ok, changed, missing, or case (another file's path differs from it only in
// letter case). The scanner matches an accepted entry's file without regard to
// case, so on a case-sensitive disk an entry for run.sh would also cover a new
// RUN.sh whose bytes nobody reviewed.
export function reviewStates(entry, files) {
  const now = fileHashes(files);
  const rows = [
    ...(entry.accepted ?? []).map((a) => ({ list: 'accepted', what: a.rule, file: a.file, recorded: a.fileHash })),
    ...(entry.partial ?? []).map((p) => ({ list: 'partial', what: p.code, file: p.file, recorded: p.fileHash })),
  ];
  const paths = Object.keys(now);
  return rows.map((r) => {
    const current = now[r.file] ?? null;
    const twins = paths.filter((p) => p !== r.file && p.toLowerCase() === r.file.toLowerCase());
    const state = current === null ? 'missing' : twins.length ? 'case' : current === r.recorded ? 'ok' : 'changed';
    return { skill: entry.name, ...r, current, state, ...(twins.length ? { twins } : {}) };
  });
}

const shortHash = (h) => (h ? h.slice(0, 12) : 'none');
const STATE = {
  // The skill hash, and so a review, leaves out metadata.json and the .git,
  // __pycache__ and __pypackages__ folders: a hit there cannot be accepted. A
  // skill at its repository's root holds only the files it lists.
  missing: () => 'no file of that name among the skill\'s hashed files (metadata.json, .git, __pycache__ and __pypackages__ are never hashed, so a hit there cannot be accepted; a skill at its repository\'s root holds only the files it lists in files)',
  case: (r) => `another file differs from it only in letter case (${r.twins.join(', ')}), and the scanner would apply the review to both; rename one`,
};
export const describe = (r) => `${r.list} ${r.what} in ${r.file}: ${STATE[r.state]?.(r) ?? `reviewed ${shortHash(r.recorded)}, now ${shortHash(r.current)}`}`;

// Throws, naming each entry whose file changed or went, before anything is scanned.
export function requireReviewed(entry, files) {
  const stale = reviewStates(entry, files).filter((r) => r.state !== 'ok');
  if (stale.length) {
    throw new Error(`these reviewed files changed, are gone or are ambiguous; re-review each one, then record its new hash (${NAME} skills reviews --pack <file>): ${stale.map(describe).join('; ')}`);
  }
}

// `aikit skills reviews --pack <file>`: every review in the resolved pack, each
// skill fetched at its pin. Read-only.
export function listReviews(packFile, { work }) {
  const { skills } = resolvePack(packFile, { work });
  return skills.filter((s) => s.accepted || s.partial).flatMap((s) => reviewStates(s, skillFiles(fetchAtPin(s, work))));
}
