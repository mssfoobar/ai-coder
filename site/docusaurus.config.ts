import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { PrismTheme } from 'prism-react-renderer';
import webpack from 'webpack';

// A design exploration (AOH-10738): SITE_VARIANT builds one of three ways to name and draw the
// method. With none set the site builds as before. See src/data/variants.ts.
const variant = ['day-one', 'four-rs', 'preflight'].includes(process.env.SITE_VARIANT ?? '') ? (process.env.SITE_VARIANT as string) : 'current';
const labels: Record<string, [string, string, string, string]> = {
  current: ['Assess', 'Set up', 'Specify', 'Share'],
  'day-one': ['Take Stock', 'House Rules', 'Risky Changes', 'Repeat Jobs'],
  'four-rs': ['Take Stock', 'Rules', 'Risk', 'Reuse'],
  preflight: ['Preflight', 'Briefing', 'Go/No-Go', 'SOPs'],
};
const [assess, setUp, specify, share] = labels[variant];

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

  // Hands the variant to the pages' own code, and marks the page so the stylesheet can tell.
  plugins: [
    () => ({
      name: 'site-variant',
      configureWebpack: () => ({ plugins: [new webpack.DefinePlugin({ 'process.env.SITE_VARIANT': JSON.stringify(variant) })] }),
      injectHtmlTags: () => ({ preBodyTags: variant === 'current' ? [] : [{ tagName: 'script', innerHTML: `document.documentElement.dataset.variant=${JSON.stringify(variant)}` }] }),
    }),
  ],

  presets: [
    [
      'classic',
      {
        // Docs-only: the five pages are docs served from the site's root.
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
        },
        blog: false,
        pages: false,
        theme: {
          customCss: ['./src/css/custom.css', './src/css/variants.css'],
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
    // The header: the site name, the five pages, then the kit, a "Staff only" tag and the theme switch.
    navbar: {
      title: 'AI Coder',
      logo: { alt: '', src: 'img/stairs.svg', width: 22, height: 22 },
      items: [
        { to: '/', label: 'Start here', position: 'left', activeBaseRegex: '^/$' },
        { to: '/assess', label: assess, position: 'left' },
        { to: '/set-up', label: setUp, position: 'left' },
        { to: '/specify', label: specify, position: 'left' },
        { to: '/share', label: share, position: 'left' },
        { href: 'https://github.com/mssfoobar/ai-coder', label: 'The kit on GitHub', position: 'right', className: 'head-kit' },
        { type: 'html', position: 'right', value: '<span class="tag">Staff only</span>', className: 'head-tag' },
      ],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
