import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'AI Coder',
  tagline: 'Build with AI coding agents. Start by finding where you stand.',

  // PLACEHOLDER: the host name waits on a decision (D451). `.invalid` can never
  // resolve, so nothing built from this can be mistaken for the real address.
  url: 'https://ai-coder-host-pending.invalid',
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
    navbar: {
      title: 'AI Coder',
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
