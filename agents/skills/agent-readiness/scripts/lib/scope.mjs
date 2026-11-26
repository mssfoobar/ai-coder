// Audit scope: which tracked paths every computation may see.

function norm(path) {
  return path.replace(/^\.\/+/, '').replace(/\/+$/, '');
}

/** True when `path` lies inside `dir` (or is it). '.' contains everything. */
export function within(path, dir) {
  const d = norm(dir);
  return d === '' || d === '.' || path === d || path.startsWith(`${d}/`);
}

/**
 * Whether a directory named by the developer is in the audit scope. Unlike a
 * file, a directory may also contain a root (`.` with roots ['svc']): the
 * application's files are still filtered by scopeTree, so only in-scope ones count.
 */
export function dirInScope(dir, { roots = ['.'], exclusions = [] } = {}) {
  return roots.some((r) => within(dir, r) || within(r, dir)) && !exclusions.some((ex) => within(dir, ex));
}

/**
 * A tree restricted to the audit scope: paths outside every root, or inside any
 * exclusion, are dropped before the inventory or sizes see them.
 */
export function scopeTree(tree, { roots = ['.'], exclusions = [] } = {}) {
  const keep = (path) => roots.some((root) => within(path, root)) && !exclusions.some((ex) => within(path, ex));
  const files = tree.files.filter(keep);
  const kept = new Set(files);
  // A symlink inside the scope must not reach a file outside it.
  const target = (path) => (tree.resolve ? tree.resolve(path) : path);
  const errors = new Map();
  const read = (path) => {
    if (!kept.has(path)) return null;
    const to = target(path);
    if (to !== null && !keep(to)) {
      errors.set(path, 'resolves outside the audit scope');
      return null;
    }
    return tree.read(path);
  };
  // Resolution is scoped too, so it cannot reveal targets outside the audit scope.
  const resolve = (path) => {
    if (!kept.has(path)) return null;
    const to = target(path);
    return to !== null && keep(to) ? to : null;
  };
  return { files, read, resolve, readError: (path) => errors.get(path) ?? tree.readError?.(path) ?? null, history: tree.history };
}
