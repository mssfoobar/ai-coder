// Finds what a built page or stylesheet would load from another host. Built-in modules only.
// Plain links (<a href>) are not loads, so links to GitHub are allowed.

// A link's rel says whether the browser fetches its href. These never load anything.
const NON_LOADING_RELS = new Set(['canonical', 'alternate', 'author', 'license', 'me', 'next', 'prev', 'help', 'bookmark']);
const LOADING_ATTRIBUTES = ['src', 'srcset', 'imagesrcset', 'data', 'poster', 'background', 'xlink:href', 'ping'];
// Only these follow an href when someone clicks; on any other element (link, base, SVG use,
// image, feImage) an href is fetched.
const CLICK_ONLY_HREF = new Set(['a', 'area']);

export function isExternal(address) {
  const value = address.trim();
  if (value.startsWith('//')) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  return scheme !== undefined && scheme !== 'data' && scheme !== 'blob';
}

const decode = (value) =>
  value.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function attributes(source) {
  const found = {};
  for (const m of source.matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    found[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return found;
}

function candidates(name, value) {
  if (name.endsWith('srcset')) return value.split(',').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean);
  if (name === 'ping') return value.split(/\s+/).filter(Boolean);
  return [value];
}

// Drops CSS comments without touching a "/*" inside a quoted string.
function withoutComments(css) {
  return css.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\/\*[\s\S]*?(?:\*\/|$)/g, (match, string) => string ?? ' ');
}

export function externalLoadsInCss(css) {
  const text = withoutComments(css);
  const loads = [];
  for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)) loads.push(m[1] ?? m[2] ?? m[3]);
  for (const m of text.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) loads.push(m[1] ?? m[2]);
  // image-set() also takes bare strings.
  for (const m of text.matchAll(/image-set\(([^;{}]*)\)/gi)) {
    for (const s of m[1].matchAll(/"([^"]*)"|'([^']*)'/g)) loads.push(s[1] ?? s[2]);
  }
  return loads.filter(isExternal);
}

export function externalLoadsInHtml(html) {
  const loads = [];
  // Inline scripts hold strings, not loads; inline styles are CSS.
  let text = html.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open, body, close) => {
    loads.push(...externalLoadsInCss(body));
    return open + close;
  });
  text = text.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2');
  const tag = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
  for (const m of text.matchAll(tag)) {
    const name = m[1].toLowerCase();
    const attrs = attributes(m[2]);
    for (const attribute of LOADING_ATTRIBUTES) {
      if (attrs[attribute]) loads.push(...candidates(attribute, attrs[attribute]).filter(isExternal));
    }
    if (attrs.style) loads.push(...externalLoadsInCss(attrs.style));
    if (name === 'meta' && attrs['http-equiv']?.toLowerCase() === 'refresh') {
      const target = /url\s*=\s*['"]?([^'"\s;]+)/i.exec(attrs.content ?? '')?.[1];
      if (target && isExternal(target)) loads.push(target);
    }
    const href = attrs.href;
    if (!href || !isExternal(href) || CLICK_ONLY_HREF.has(name)) continue;
    const rels = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const nonLoadingLink = name === 'link' && rels.length > 0 && rels.every((rel) => NON_LOADING_RELS.has(rel));
    if (!nonLoadingLink) loads.push(href);
  }
  return loads;
}
