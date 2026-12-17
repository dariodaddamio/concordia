import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightThemeBlack from 'starlight-theme-black';

export default defineConfig({
  site: 'https://dariodaddamio.github.io',
  base: '/concordia',
  integrations: [starlight({
    title: 'Concordia',
    description: 'Run Claude Code, Codex, Grok Build and opencode chats in one Windows app.',
    plugins: [starlightThemeBlack({ docs: { showMarkdownActions: false }, navLinks: [
      { label: 'Docs', link: '/' },
      { label: 'Releases', link: 'https://github.com/dariodaddamio/concordia/releases' },
    ] })],
    social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/dariodaddamio/concordia' }],
    editLink: { baseUrl: 'https://github.com/dariodaddamio/concordia/edit/main/site/' },
    sidebar: [
      { label: 'Start here', items: [{ label: 'Overview', link: '/' }, { label: 'Install', slug: 'install' }, { label: 'Quick start', slug: 'quick-start' }] },
      { label: 'Use Concordia', items: [{ label: 'Features', slug: 'features' }, { label: 'Providers', slug: 'providers' }, { label: 'Harness and memory', slug: 'harness-memory' }, { label: 'Commands', slug: 'commands' }, { label: 'Configuration', slug: 'configuration' }, { label: 'Safety', slug: 'safety' }] }
    ]
  })]
});
