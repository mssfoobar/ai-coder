// Secret redaction and Markdown escaping for report text. redactSecrets and the
// escape chain are carried over from the first design, whose review rounds and
// tests established each rule; escapeMarkdown (the chain without redaction) and
// the `*` / `~` escapes are new in 0.15.0. localPathScrubber (0.18.1) replaces
// the assessor's own checkout and home paths, literally, after redaction.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';

export function redactSecrets(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/gi, '[REDACTED PEM]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED TOKEN]')
    .replace(/\b(?:ghp|github_pat|sk|xoxb|xoxp)_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED TOKEN]')
    // Hyphenated LLM provider keys. The underscore rule above cannot match these,
    // and the shape is a credential that common secret scanners miss.
    .replace(/\bsk-(?:ant|proj)-[A-Za-z0-9_-]{12,}\b/gi, '[REDACTED TOKEN]')
    // `\b` cannot match before `secret` inside AWS_SECRET_ACCESS_KEY, because `_` is a
    // word character — so the identifier form of the commonest cloud credential slipped
    // through the key/value rule above.
    .replace(/[\w-]*(?:secret|token|password|passwd|api[_-]?key|private[_-]?key)[\w-]*["']?\s*[:=]\s*["']?(?!\[REDACTED\])[^\s,;"'}\]]+/gi, (match) => `${match.split(/["']?\s*[:=]/)[0].replace(/["']$/, '')}=[REDACTED]`)
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED TOKEN]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi, 'Bearer [REDACTED]')
    // Credentialed URIs: the password sits between `://user:` and `@`.
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, '$1:[REDACTED]@')
    // An excerpt is truncated by nature, so a PEM header with no matching footer is
    // the NORMAL shape here; the anchored rule above only catches complete blocks.
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, '[REDACTED PEM]');
}

export function markdownText(value) {
  // Escapes a value for a Markdown table cell in a file written to disk. This is
  // not HTML sanitization: the Markdown rendering is written to readiness.md and
  // never reaches a DOM, template or response sink. The HTML rendering escapes
  // on its own: the shared page escapes every string it prints (lib/html.mjs).
  // Most of the chain is additive rather than stripping, which is what makes it
  // safe where the rule warns a denylist would not be: `&`, `<` and `>` become
  // entities, so a hostile excerpt stays literal text even when a viewer such as
  // GitHub renders the Markdown to HTML, and the escaped brackets/parens stop it
  // forming a link. The two exceptions are deliberate and lossy: `\n` and `\r`
  // are REPLACED with a space, because a newline would end the table row outright.
  // `\\` is doubled first so the escapes added after it survive.
  // The escapes are asserted by 'markdown escaping neutralises every table-breaking
  // character' and 'ampersand and lone carriage return are escaped in table
  // cells' in the kit's agents/tests/agent-readiness/readiness.test.mjs.
  return escapeMarkdown(redactSecrets(String(value ?? '')));
}


/**
 * Bidirectional-text controls in repository text would reorder the rendered
 * text around them (a value can make the words after it read backwards), so
 * both renderings show each as a replacement character.
 */
export const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * The escaping half of markdownText, without redaction, for values checked
 * against the table (criterion ids, groups, skip kinds), which redaction must
 * not rewrite.
 */
export function escapeMarkdown(value) {
  // nosemgrep: javascript.audit.detect-replaceall-sanitization.detect-replaceall-sanitization
  return String(value ?? '').replace(BIDI_CONTROLS, '\uFFFD').replaceAll('\\', '\\\\').replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '\\|').replaceAll('`', '\\`').replaceAll('[', '\\[').replaceAll(']', '\\]').replaceAll('(', '\\(').replaceAll(')', '\\)').replaceAll('!', '\\!').replaceAll('*', '\\*').replaceAll('~', '\\~');
}

/**
 * A key that names a credential. In JSON the name and the value are separate
 * strings, so the `password=...` rule in redactSecrets never sees them together:
 * a string or number under such a key is redacted whole. A key whose value is an
 * object or a list is not itself redacted (a score keyed `secrets_management`
 * is a criterion, not a credential); its contents are judged by their own keys,
 * and the strings and numbers listed directly under it are redacted.
 */
const SECRET_NAME = /secret|token|password|passwd|api[_-]?key|private[_-]?key/i;
const REDACTED = '[REDACTED]';

/**
 * A name and its value held apart, as a commit trailer's `{key, value}`: the
 * value is redacted whole when the name is a credential's, since neither the
 * `password=...` rule nor the object-key rule sees the two together.
 */
const isScalar = (v) => typeof v === 'string' || typeof v === 'number';
export const redactNamedValue = (name, value) => (SECRET_NAME.test(String(name)) && isScalar(value) ? REDACTED : value);

// ── the assessor's local paths ──────────────────────────────────────────────

const NAME = String.raw`\p{L}\p{M}\p{N}_~+@\-`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const realOrNull = (p) => { try { return realpathSync(p); } catch { return null; } };

/** A path and its realpath, as far as it resolves. */
export const withRealpath = (p) => [p, realOrNull(p)].filter(Boolean);

/**
 * The literal spellings of one absolute path: without a trailing separator,
 * with `/` or `\` separators, and on macOS with and without the `/private`
 * that /tmp and /var resolve under. Nothing else: no pattern for other paths.
 */
function spellings(path) {
  const p = String(path ?? '').replace(/[\\/]+$/, '');
  if (p.length < 2 || /^[A-Za-z]:$/.test(p)) return []; // never a filesystem root
  const forms = [p];
  if (/^\/(tmp|var)\//.test(p)) forms.push(`/private${p}`);
  if (/^\/private\/(tmp|var)\//.test(p)) forms.push(p.slice('/private'.length));
  return forms.flatMap((f) => [f, f.replaceAll('\\', '/'), f.replaceAll('/', '\\')]);
}

/**
 * A function replacing the literal checkout and home paths in a string: the
 * checkout's own path becomes repository-relative (`<top>/x` is `x`, `<top>`
 * is `.`) and the home prefix becomes `[HOME]`. A `checkout` entry may be a
 * `[path, relative]` pair, a directory above the checkout and its path from
 * it (`[<top>, '..']` makes `<top>/x` `../x`), so every path keeps one frame.
 * A path is replaced only as a whole path: not inside a longer name
 * (`/Users/alice2`, `/Users/alicé`, `/Users/alice~`), not after a word, a dot or a separator (`/mnt/Users/alice`,
 * `src/Users/alice`, `https://host/Users/alice`), except after `://`
 * (`file:///Users/alice`), after an escaped `\n` or `\t` copied from JSON, or
 * glued to the start of a word by one `+ - @ ~` (a diff line, `@file`) or a
 * one-letter flag (`-I/Users/alice`).
 * `home` defaults to os.homedir() and its realpath.
 */
export function localPathScrubber({ checkout = [], home = withRealpath(homedir()) } = {}) {
  const kind = new Map();
  for (const p of home.flatMap(spellings)) kind.set(p, null);
  for (const entry of checkout) {
    const [path, rel] = Array.isArray(entry) ? entry : [entry, ''];
    for (const p of spellings(path)) kind.set(p, rel);
  }
  if (!kind.size) return (s) => s;
  const alts = [...kind.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- built from escaped literals
  // A name character is a letter, mark or digit in any script, or `_ - ~ + @`.
  const re = new RegExp(`(?:(?<![${NAME}.\\\\/])|(?<=:\\/\\/)|(?<=(?:^|[\\s"'\`=(,;])(?:[-+@~]|-[A-Za-z]))|(?<=\\\\[nt]))(${alts})(?![${NAME}]|\\.[${NAME}])([\\\\/](?=[^\\s"'\`\\\\/)\\]}>,;]))?`, 'gu');
  // The checkout itself is `.`, or `./` before a full stop, which `..` would misread as the parent.
  const relative = (rel, sep, after) => (sep ? (rel ? rel + sep : '') : `${rel || '.'}${after === '.' ? '/' : ''}`);
  return (s) => s.replace(re, (m, path, sep, at, all) => {
    const rel = kind.get(path);
    return rel === null ? `[HOME]${sep ?? ''}` : relative(rel, sep, all[at + m.length]);
  });
}

/**
 * Walks a JSON value: strings are redacted, object keys are redacted like any
 * string, a scalar under a credential's name is redacted whole, and
 * `keep(path, value)` leaves a subtree as it is. `text` redacts one string.
 */
function walk(value, path, keep, text) {
  if (keep(path, value)) return value;
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) return value.map((v, i) => walk(v, [...path, i], keep, text));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [text(k), underName(k, v, [...path, k], keep, text)]));
}

function underName(key, value, path, keep, text) {
  if (!SECRET_NAME.test(key) || keep(path, value)) return walk(value, path, keep, text);
  if (isScalar(value)) return REDACTED;
  if (Array.isArray(value)) return value.map((v, i) => (isScalar(v) ? REDACTED : walk(v, [...path, i], keep, text)));
  return walk(value, path, keep, text);
}

/** Secret redaction, then the checkout's and home's literal paths. */
export function redactText({ checkout = [] } = {}) {
  const scrub = localPathScrubber({ checkout });
  return (value) => (typeof value === 'string' ? scrub(redactSecrets(value)) : value);
}

/**
 * Every string in a JSON value redacted, and every credential written as a key
 * and value; the home path, and the `checkout` paths given, replaced.
 */
export function redactAll(value, { checkout = [] } = {}) {
  return walk(value, [], () => false, redactText({ checkout }));
}

/**
 * Paths whose strings are kept as written, `*` standing for any list index.
 * Each holds an identifier that validation checks exactly, against the table
 * or against what it recomputes from the checkout, so it cannot carry free
 * text: redacting one would only change what it names (an application
 * directory named like a token, say) and make the report fail validation.
 * `named` must match inventoried applications, a score's skips are
 * recomputed, and the rest are compared as written.
 */
const KEEP = [
  ['inventory', '*', 'id'],
  ['inventory', '*', 'dir'],
  ['named', '*'],
  ['scores', 'general', 'skips', '*', 'app'],
  ['verdicts', '*', 'criterion'],
  ['verdicts', '*', 'app'],
  ['verdicts', '*', 'disjuncts', '*', 'id'],
  ['verdicts', '*', 'checked', '*', 'id'],
  ['proposals', '*', 'criterion'],
  ['proposals', '*', 'app'],
  ['proposals', '*', 'moves', '*'],
  ['changes', '*', 'criterion'],
  ['changes', '*', 'app'],
  ['repository'],
];

/**
 * The audit's path lists, which validation recomputes the inventory from. An entry is kept only when it names a tracked file
 * or directory (`isTracked`), so it is an identifier of the checkout; any
 * other entry, such as an untracked exclusion (`node_modules`), is free text
 * and is redacted, which leaves a plain repository-relative path as given.
 * Validation checks the redacted entry's shape again before anything is written.
 */
const AUDIT_PATHS = [
  ['audit', 'roots', '*'],
  ['audit', 'exclusions', '*'],
  ['audit', 'developerAdded', '*'],
];

const matches = (k, path) => k.length <= path.length && k.every((seg, i) => seg === '*' ? typeof path[i] === 'number' : seg === path[i]);

/**
 * A predicate: whether a path, as a developer writes it in the audit scope
 * (`./svc`, `svc/`), names a tracked file or directory of `tree`. `.` names
 * the whole checkout.
 */
export function trackedPathIn(tree) {
  const files = tree?.files ?? [];
  return (raw) => {
    const p = String(raw).replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    return p === '' || p === '.' || files.some((f) => f === p || f.startsWith(`${p}/`));
  };
}

/**
 * A report with every string redacted, deny by default: whatever the assessed
 * repository, the assessor or an earlier report wrote, under any key, known or
 * not, the keys included, and a credential written as a key and value. Only
 * the identifier paths in KEEP, and the audit path entries `isTracked` accepts,
 * are left as they are, each checked exactly by validation. Every other string
 * also loses the `checkout` paths and the home path (localPathScrubber). Enumerations,
 * versions, hashes and ids that are not kept have no secret shape, so
 * redaction leaves them unchanged too. Redaction is idempotent, so a redacted
 * report redacts to itself.
 */
export function redactReport(report, { isTracked = () => false, checkout = [] } = {}) {
  if (report === null || typeof report !== 'object' || Array.isArray(report)) return report;
  const keep = (path, value) => KEEP.some((k) => matches(k, path))
    || (typeof value === 'string' && AUDIT_PATHS.some((k) => k.length === path.length && matches(k, path)) && isTracked(value));
  return walk(report, [], keep, redactText({ checkout }));
}
