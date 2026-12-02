// The resolver: a pack file in, a flat list of pinned skills out.
//
// - An `own` skill with no pin is the pack's repository at the commit the pack
//   was read at. For a local file that is HEAD, and the skill folder must be
//   exactly as committed.
// - Each `uses` entry fetches another pack at its pin, loads it with the same
//   strict loader, resolves it the same way and keeps the named skills plus what
//   they require. Only skills cross: a used pack's `prerequisites` are dropped.
// - Chains are followed; a pack that comes back into its own chain is a loop.
// - A name may appear once, unless source, commit, path and files are equal.
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fetchFileAtPin } from './fetch.mjs';
import { loadManifest, parseManifest, selectSkills } from './manifest.mjs';
import { runGit } from './git.mjs';

const short = (commit) => commit.slice(0, 12);
// A skill at its repository's root is pinned by its files too, in any order.
const filesOf = (s) => (s.files ? [...s.files].sort() : []);
const where = (s) => `${s.source} ${s.commit} ${s.path}${s.files ? ` files ${filesOf(s).join(', ')}` : ''}`;

// How a pack is known on a chain: by its name, and once fetched by its address
// and path at any commit. Pinned commits alone could never form a loop; the
// same pack at another commit is still the same pack coming back.
const identities = (data, address) => [
  ...(data.name ? [`name ${data.name}`] : []),
  ...(address ? [`file ${address.source} ${address.path}`] : []),
];

// The local repository holding the pack file, read once and only when an own
// skill needs a pin.
function localRepo(file) {
  let cached;
  return () => {
    if (cached) return cached;
    const top = runGit(['-C', dirname(file), 'rev-parse', '--show-toplevel'], { allowFail: true });
    if (top.status !== 0) throw new Error(`an own skill with no source and commit needs the pack in a git repository; ${file} is not in one`);
    const root = realpathSync(top.stdout);
    const head = runGit(['-C', root, 'rev-parse', 'HEAD^{commit}'], { allowFail: true });
    if (head.status !== 0) throw new Error(`the repository at ${root} has no commit yet`);
    cached = { root, commit: head.stdout };
    return cached;
  };
}

// An own skill pinned to HEAD of the local repository: refused when its folder
// is not committed there, or differs from what is committed.
function pinToHead(entry, repo) {
  const { root, commit } = repo();
  const tree = runGit(['-C', root, 'ls-tree', '-d', '--name-only', commit, '--', entry.path], { allowFail: true });
  if (tree.status !== 0 || tree.stdout !== entry.path) throw new Error(`${entry.name}: ${entry.path} is not a committed folder at HEAD (${short(commit)}); commit it first`);
  const changed = runGit(['-C', root, 'status', '--porcelain', '--untracked-files=all', '--ignored=no', '--', entry.path]).stdout;
  if (changed) throw new Error(`${entry.name}: ${entry.path} differs from HEAD (${short(commit)}); commit or undo these first:\n${changed}`);
  return { source: `file://${root}`, commit };
}

function addSkill(out, skill) {
  const had = out.find((s) => s.name === skill.name);
  if (!had) {
    out.push(skill);
  } else if (had.source !== skill.source || had.commit !== skill.commit || had.path !== skill.path || JSON.stringify(filesOf(had)) !== JSON.stringify(filesOf(skill))) {
    throw new Error(`skill "${skill.name}" is reached twice with different pins: from ${had.pack} (${where(had)}) and from ${skill.pack} (${where(skill)})`);
  } else if (JSON.stringify([had.accepted ?? [], had.partial ?? []]) !== JSON.stringify([skill.accepted ?? [], skill.partial ?? []])) {
    // Whichever came first would decide what the scanner may drop or skip.
    throw new Error(`skill "${skill.name}" is reached twice with different accepted hits or partial files: from ${had.pack} and from ${skill.pack}; list them in one place`);
  }
}

// The skills a pack resolves to, each pinned and labelled with its home pack.
// `pinOwn` pins an own skill that has none. `chain` holds the packs above.
// `seen` holds each pack already resolved, by address, commit and path, so a
// pack reached many ways is fetched once; `limits` caps depth and pack count.
function resolveData(data, { label, ids, pinOwn, chain, work, seen, limits }) {
  const here = [...chain, { label, ids }];
  const out = [];
  for (const [i, use] of (data.uses ?? []).entries()) {
    const usedLabel = `${use.source} ${short(use.commit)} ${use.path}`;
    if (here.length > limits.maxDepth) throw new Error(`uses chain deeper than ${limits.maxDepth} packs: ${[...here.map((p) => p.label), usedLabel].join(' uses ')}`);
    const key = `${use.source}\0${use.commit}\0${use.path}`;
    if (!seen.has(key)) {
      if (seen.size >= limits.maxPacks) throw new Error(`uses reaches more than ${limits.maxPacks} packs`);
      const file = fetchFileAtPin({ name: 'pack', ...use }, work);
      try {
        seen.set(key, { used: parseManifest(JSON.parse(readFileSync(file, 'utf8'))) });
      } catch (error) {
        throw new Error(`${label}: uses[${i}] (${usedLabel}): ${error.message}`);
      }
    }
    const entry = seen.get(key);
    const { used } = entry;
    const name = used.name ?? usedLabel;
    const usedIds = identities(used, use);
    // Checked on every reach, memoised or not: a loop depends on the chain.
    const back = here.findIndex((p) => p.ids.some((id) => usedIds.includes(id)));
    if (back !== -1) throw new Error(`uses loop: ${[...here.slice(back).map((p) => p.label), name].join(' uses ')}`);
    entry.skills ??= resolveData(used, {
      label: name, ids: usedIds, chain: here, work, seen, limits,
      pinOwn: () => ({ source: use.source, commit: use.commit }),
    });
    const { skills } = entry;
    const wanted = use.skills ?? skills.map((s) => s.name);
    for (const n of wanted) if (!skills.some((s) => s.name === n)) throw new Error(`${label}: uses[${i}]: ${name} has no skill named "${n}"`);
    for (const s of selectSkills({ skills }, wanted)) addSkill(out, s);
  }
  for (const s of selectSkills(data)) {
    const pin = s.source === undefined ? pinOwn(s) : {};
    addSkill(out, { ...s, ...pin, pack: s.pack ?? label });
  }
  return out;
}

/**
 * Resolve the pack in `file`: { pack, label, skills, prerequisites }. Only the
 * root pack's prerequisites come back. `work` is a scratch folder for fetches.
 */
export const LIMITS = { maxDepth: 16, maxPacks: 100 };

export function resolvePack(file, { work, limits = LIMITS }) {
  const full = realpathSync(file);
  const pack = loadManifest(full);
  const label = pack.name ?? basename(full);
  const repo = localRepo(full);
  const skills = resolveData(pack, {
    label, ids: identities(pack), chain: [], work, seen: new Map(), limits,
    pinOwn: (entry) => pinToHead(entry, repo),
  });
  return { pack, label, skills, prerequisites: pack.prerequisites ?? [] };
}

