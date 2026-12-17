import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightThemeBlack from 'starlight-theme-black';

const docsNavigation = {
  name: 'concordia-docs-navigation',
  hooks: {
    'config:setup': ({ config, updateConfig }) => {
      updateConfig({ components: { ...config.components, SiteTitle: './src/components/SiteTitle.astro' } });
    },
  },
};

export default defineConfig({
  site: 'https://dariodaddamio.github.io',
  base: '/concordia',
  integrations: [starlight({
    title: 'Concordia',
    description: 'Run Claude Code, Codex, Grok Build, opencode and Antigravity chats in one Windows app.',
    favicon: '/favicon.svg',
    plugins: [starlightThemeBlack({ docs: { showMarkdownActions: false } }), docsNavigation],
    components: { Search: './src/components/Search.astro' },
    customCss: ['./src/styles/docs.css'],
    social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/dariodaddamio/concordia' }],
    editLink: { baseUrl: 'https://github.com/dariodaddamio/concordia/edit/main/site/' },
    sidebar: [
      { label: 'Start here', items: [{ label: 'Overview', link: '/' }, { label: 'Install', slug: 'install' }, { label: 'Quick start', slug: 'quick-start' }] },
      { label: 'Use Concordia', items: [{ label: 'Features', slug: 'features' }, { label: 'Providers', slug: 'providers' }, { label: 'Harness and memory', slug: 'harness-memory' }, { label: 'Commands', slug: 'commands' }, { label: 'Configuration', slug: 'configuration' }, { label: 'Safety', slug: 'safety' }, { label: 'Provider terms', slug: 'provider-terms' }] }
    ]
  })]
});
