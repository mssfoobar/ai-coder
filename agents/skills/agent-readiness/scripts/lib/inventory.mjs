// Application inventory and selection.
import { within } from './scope.mjs';

const BUILD_FILE = /(^|\/)(Dockerfile|[^/]+\.Dockerfile|Containerfile)$/;
export const EXCLUDED_WORDS = ['fixture', 'fixtures', 'template', 'templates', 'asset', 'assets', 'example', 'examples', 'test', 'tests', 'testdata'];
const STACK_ORDER = [
  ['Cargo.toml', 'rust'], ['go.mod', 'go'], ['pom.xml', 'jvm'], ['build.gradle', 'jvm'], ['build.gradle.kts', 'jvm'],
  ['pyproject.toml', 'python'], ['requirements.txt', 'python'], ['package.json', 'node'],
];
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|svelte|vue|go|java|kt|py|rs|cs|rb)$/;

export class SelectionError extends Error {}

const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');
const base = (path) => path.slice(path.lastIndexOf('/') + 1);
const byteCompare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

function excludedSegment(segment) {
  return EXCLUDED_WORDS.some((word) => segment === word || segment.endsWith(`-${word}`));
}

/** True when a file lies under a directory the inventory excludes (fixtures, templates, assets…). */
export function excludedPath(path) {
  return dirOf(path).split('/').some(excludedSegment);
}

/** Strictly inside: `inner` is a proper subdirectory of `outer`. */
function strictlyInside(inner, outer) {
  return inner !== outer && (outer === '.' ? inner !== '.' : inner.startsWith(`${outer}/`));
}

function stackOf(dir, fileSet) {
  const prefix = dir === '.' ? '' : `${dir}/`;
  return STACK_ORDER.find(([manifest]) => fileSet.has(prefix + manifest))?.[1] ?? 'other';
}

/**
 * Build the inventory from a scoped tree. One application per container build
 * file; build files in a subdirectory of another application's directory belong
 * to it; the root application and developer-added directories absorb nothing.
 * Where those rules find no application that holds code (no build file, or
 * only build files beside no code, such as `docker/Dockerfile`), the
 * repository is also one application at its root, when the root is in the
 * audit scope: a library, a CLI or a single service is still something an
 * agent builds and tests as a unit.
 */
export function buildInventory(tree, { developerAdded = [], inScope = () => true } = {}) {
  const buildFiles = tree.files.filter((f) => BUILD_FILE.test(f) && !excludedPath(f));
  const dirs = [...new Set(buildFiles.map(dirOf))].sort(byteCompare);
  const appDirs = dirs.filter((d) => !dirs.some((o) => o !== '.' && strictlyInside(d, o)));
  const apps = [];
  for (const dir of appDirs) {
    const own = buildFiles.filter((f) => dirOf(f) === dir).sort(byteCompare);
    for (const file of own) apps.push({ id: own.length > 1 ? `${dir}#${base(file)}` : dir, dir, developerAdded: false });
  }
  for (const raw of developerAdded) {
    const dir = raw.replace(/^(\.\/)+/, '').replace(/\/+$/, '') || '.';
    // Outside the audit scope, or a directory the build-file rule already found: nothing to add.
    if (!inScope(dir) || apps.some((a) => a.dir === dir)) continue;
    apps.push({ id: dir, dir, developerAdded: true });
  }
  if (!sized(tree, apps).some((a) => a.sampleable) && inScope('.') && !apps.some((a) => a.dir === '.')) {
    const root = { id: '.', dir: '.', developerAdded: false };
    // Only a root that itself holds code: a tree with no code anywhere gains nothing from one more empty application.
    if (apps.length === 0 || sized(tree, [...apps, root]).at(-1).sampleable) apps.push(root);
  }
  const seen = new Set();
  for (const a of apps) {
    if (seen.has(a.id)) throw new SelectionError(`two applications share the identifier ${a.id}; rename the directory or its build files`);
    seen.add(a.id);
  }
  return sized(tree, apps);
}

/** Each application with its stack and the code files no application nested in it holds. */
function sized(tree, apps) {
  const fileSet = new Set(tree.files);
  const allDirs = [...new Set(apps.map((a) => a.dir))];
  return apps.map((app) => {
    const nested = allDirs.filter((d) => strictlyInside(d, app.dir));
    const size = tree.files.filter((f) => within(f, app.dir) && CODE.test(f) && !nested.some((n) => within(f, n))).length;
    return { ...app, stack: stackOf(app.dir, fileSet), size, sampleable: size > 0 };
  });
}

/**
 * Every application with code is assessed. A caller or draft that gives a
 * sample size is refused rather than silently widened, so nobody believes a
 * full run was a sample.
 */
export function rejectSampleSize(options) {
  if (options && Object.hasOwn(options, 'sampleSize')) {
    throw new SelectionError('sampleSize is no longer a selection input: every application with code is assessed; name applications in `named` for a focused run');
  }
}

/**
 * Select applications. Returns { selected: [ids in order], selection: {id: label} }.
 * With no names, every sampleable application (size above 0) is selected, in
 * byte order of identifier. Labels: all-sampleable, developer-selected,
 * not-selected.
 */
export function selectApplications(inventory, options = {}) {
  rejectSampleSize(options);
  const { named = [] } = options;
  const label = Object.fromEntries(inventory.map((a) => [a.id, 'not-selected']));
  if (named.length > 0) {
    const selected = [];
    const unmatched = [];
    for (const [i, name] of named.entries()) {
      const hits = inventory.filter((a) => a.id === name || a.dir === name);
      if (hits.length === 0) unmatched.push(`named[${i}]`);
      for (const hit of hits) {
        if (selected.includes(hit.id)) throw new SelectionError(`application selected more than once: ${hit.id}`);
        selected.push(hit.id);
      }
    }
    if (unmatched.length) throw new SelectionError(`no inventoried application matches: ${unmatched.join(', ')}`);
    for (const id of selected) label[id] = 'developer-selected';
    return { selected, selection: label };
  }
  const selected = inventory.filter((a) => a.sampleable).map((a) => a.id).sort(byteCompare);
  for (const id of selected) label[id] = 'all-sampleable';
  return { selected, selection: label };
}
