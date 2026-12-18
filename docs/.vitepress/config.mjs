import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Helion',
  description:
    'Helion is a dual-interface (CLI + Desktop) AI agent harness for cloud and local models.',
  cleanUrls: true,
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/' },
      { text: 'Concepts', link: '/concepts/' },
      { text: 'Configuration', link: '/configuration/' },
      { text: 'CLI', link: '/cli/' },
      { text: 'Desktop', link: '/desktop/' },
      { text: 'MCP', link: '/mcp/' },
      { text: 'Security', link: '/security/' },
      { text: 'Performance', link: '/performance' },
    ],
    sidebar: [
      {
        text: 'Getting Started',
        items: [
          { text: 'Overview', link: '/guide/' },
          { text: 'Quick Start', link: '/guide/quick-start' },
          { text: 'First Run', link: '/guide/first-run' },
        ],
      },
      {
        text: 'Concepts',
        items: [
          { text: 'Headless Core', link: '/concepts/core' },
          { text: 'Provider Layer', link: '/concepts/providers' },
          { text: 'Permissions', link: '/concepts/permissions' },
          { text: 'Retrieval (RAG)', link: '/concepts/retrieval' },
          { text: 'Sessions', link: '/concepts/sessions' },
          { text: 'Observability & Audit', link: '/concepts/observability' },
          { text: 'Evaluation & Benchmarks', link: '/concepts/evaluations' },
        ],
      },
      {
        text: 'Configuration',
        items: [
          { text: 'models.yaml', link: '/configuration/models-yaml' },
          { text: 'permissions.json', link: '/configuration/permissions' },
          { text: 'Sandbox Policy', link: '/configuration/sandbox' },
        ],
      },
      {
        text: 'CLI',
        items: [
          { text: 'Commands', link: '/cli/commands' },
          { text: 'TUI', link: '/cli/tui' },
          { text: 'Slash Commands', link: '/cli/slash-commands' },
          { text: 'Custom Commands', link: '/cli/custom-commands' },
        ],
      },
      {
        text: 'Desktop',
        items: [
          { text: 'Overview', link: '/desktop/' },
          { text: 'Building', link: '/desktop/building' },
          { text: 'Troubleshooting', link: '/desktop/troubleshooting' },
        ],
      },
      {
        text: 'MCP',
        items: [
          { text: 'Configuration', link: '/mcp/configuration' },
          { text: 'Writing a Server', link: '/mcp/writing-a-server' },
          { text: 'Security', link: '/mcp/security' },
        ],
      },
      {
        text: 'Security',
        items: [
          { text: 'Sandbox', link: '/security/sandbox' },
          { text: 'Escape Tests', link: '/security/escape-tests' },
        ],
      },
      {
        text: 'Performance',
        items: [{ text: 'Decision Log', link: '/performance' }],
      },
    ],
  },
});
