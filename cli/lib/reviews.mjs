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
// ok, changed or missing.
export function reviewStates(entry, files) {
  const now = fileHashes(files);
  const rows = [
    ...(entry.accepted ?? []).map((a) => ({ list: 'accepted', what: a.rule, file: a.file, recorded: a.fileHash })),
    ...(entry.partial ?? []).map((p) => ({ list: 'partial', what: p.code, file: p.file, recorded: p.fileHash })),
  ];
  return rows.map((r) => {
    const current = now[r.file] ?? null;
    return { skill: entry.name, ...r, current, state: current === null ? 'missing' : current === r.recorded ? 'ok' : 'changed' };
  });
}

const shortHash = (h) => (h ? h.slice(0, 12) : 'none');
export const describe = (r) => `${r.list} ${r.what} in ${r.file}: ${r.state === 'missing' ? 'no such file in the skill' : `reviewed ${shortHash(r.recorded)}, now ${shortHash(r.current)}`}`;

// Throws, naming each entry whose file changed or went, before anything is scanned.
export function requireReviewed(entry, files) {
  const stale = reviewStates(entry, files).filter((r) => r.state !== 'ok');
  if (stale.length) {
    throw new Error(`these files changed since they were reviewed; re-review each one, then record its new hash (${NAME} skills reviews --pack <file>): ${stale.map(describe).join('; ')}`);
  }
}

// `aikit skills reviews --pack <file>`: every review in the resolved pack, each
// skill fetched at its pin. Read-only.
export function listReviews(packFile, { work }) {
  const { skills } = resolvePack(packFile, { work });
  return skills.filter((s) => s.accepted || s.partial).flatMap((s) => reviewStates(s, skillFiles(fetchAtPin(s, work))));
}
