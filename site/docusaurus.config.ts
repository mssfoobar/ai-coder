import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { PrismTheme } from 'prism-react-renderer';

// Code sits on a dark sign panel in both themes. Comments in the site's grey, strings in a light
// red; the rest is plain. The values match --on-sign, --sign-2 and --sign-string in custom.css.
const signPanel: PrismTheme = {
  plain: { color: '#f3f4f6', backgroundColor: '#111827' },
  styles: [
    { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: '#a3a3a3', fontStyle: 'italic' } },
    { types: ['string', 'attr-value', 'char', 'regex', 'url'], style: { color: '#ff9aa5' } },
    { types: ['keyword', 'builtin', 'function', 'variable', 'constant', 'number', 'boolean'], style: { color: '#ffffff', fontWeight: '700' } },
    { types: ['punctuation', 'operator'], style: { color: '#d1d5db' } },
  ],
};

const config: Config = {
  title: 'AI Coder',
  tagline: 'Build with AI coding agents. Start by finding where you stand.',

  // The host (D451).
  url: 'https://aicoder.agilopshub.com',
  favicon: 'img/roundel.svg',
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

  presets: [
    [
      'classic',
      {
        // Docs-only: the three pages are docs served from the site's root.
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
      theme: signPanel,
      darkTheme: signPanel,
    },
    // The sign band: the site name, the three pages, then the kit, a "Staff only" plate and the theme switch.
    navbar: {
      title: 'AI Coder',
      logo: { alt: '', src: 'img/roundel.svg', width: 20, height: 20 },
      items: [
        { to: '/', label: 'Start here', position: 'left', activeBaseRegex: '^/$' },
        { to: '/assess', label: 'Assess', position: 'left' },
        { to: '/set-up', label: 'Set up', position: 'left' },
        { href: 'https://github.com/mssfoobar/ai-coder', label: 'The kit on GitHub', position: 'right', className: 'band-kit' },
        { type: 'html', position: 'right', value: '<span class="plate plate--band">Staff only</span>', className: 'band-plate' },
      ],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
