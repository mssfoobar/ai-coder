import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { PrismTheme } from 'prism-react-renderer';

// Code sits on a dark panel in both themes. Comments in grey, strings in a light red; the rest is
// plain. The values match --on-code, --code-2 and --code-string in custom.css.
const codePanel: PrismTheme = {
  plain: { color: '#f4f1f1', backgroundColor: '#1a1516' },
  styles: [
    { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: '#b0a8a9', fontStyle: 'italic' } },
    { types: ['string', 'attr-value', 'char', 'regex', 'url'], style: { color: '#ff9d92' } },
    { types: ['keyword', 'builtin', 'function', 'variable', 'constant', 'number', 'boolean'], style: { color: '#ffffff', fontWeight: '700' } },
    { types: ['punctuation', 'operator'], style: { color: '#d6cfd0' } },
  ],
};

const config: Config = {
  title: 'AI Coder',
  tagline: 'A method and a kit for bringing AI coding agents into a system your team already has.',

  // The host (D451).
  url: 'https://aicoder.agilopshub.com',
  favicon: 'img/stairs.svg',
  baseUrl: '/',
  trailingSlash: false,

  // Every internal link and anchor must resolve, or the build fails.
  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',
  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'throw',
      onBrokenMarkdownImages: 'throw',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  // A page at each address the site had before the stops were renamed (src/data/redirects.ts).
  // Named by path, so the config imports nothing that Node cannot load on its own (the tests import it).
  plugins: ['./plugins/redirects.ts'],

  presets: [
    [
      'classic',
      {
        // Docs-only: the pages are docs served from the site's root.
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
        },
        blog: false,
        pages: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    colorMode: {
      respectPrefersColorScheme: true,
    },
    prism: {
      theme: codePanel,
      darkTheme: codePanel,
    },
    // The header: the site name, Start here and the five stops, then the kit, a "Staff only" tag and
    // the theme switch.
    navbar: {
      title: 'AI Coder',
      logo: { alt: '', src: 'img/stairs.svg', width: 22, height: 22 },
      items: [
        { to: '/', label: 'Start here', position: 'left', activeBaseRegex: '^/$' },
        { to: '/preflight', label: 'Preflight', position: 'left' },
        { to: '/briefing', label: 'Briefing', position: 'left' },
        { to: '/cross-check', label: 'Cross-Check', position: 'left' },
        { to: '/go-no-go', label: 'Go/No-Go', position: 'left' },
        { to: '/sops', label: 'SOPs', position: 'left' },
        { href: 'https://github.com/mssfoobar/ai-coder', label: 'The kit on GitHub', position: 'right', className: 'head-kit' },
        { type: 'html', position: 'right', value: '<span class="tag">Staff only</span>', className: 'head-tag' },
      ],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
