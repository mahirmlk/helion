export const repo = 'https://github.com/mahirmlk/helion';
const tree = repo + '/blob/main/';
export const docs = tree + 'docs/';
export type Product = 'CLI' | 'Desktop';

export const release = {
  version: 'v0.1.0',
  previewTag: 'preview-0.1.0-aba37a5',
  status: 'Developer preview',
  links: {
    quick: docs + 'guide/quick-start.md',
    staging: repo + '/actions/runs/52452633988',
    prerequisites: tree + 'CONTRIBUTING.md',
    desktopGuide: docs + 'desktop/index.md',
    models: docs + 'configuration/models-yaml.md',
    permissions: docs + 'concepts/permissions.md',
    policy: docs + 'configuration/permissions.md',
    mcp: docs + 'mcp/configuration.md',
    cli: docs + 'cli/index.md',
    commands: docs + 'cli/slash-commands.md',
    custom: docs + 'cli/custom-commands.md',
    security: tree + 'SECURITY.md',
    issues: repo + '/issues',
    license: tree + 'LICENSE',
    changes: tree + 'CHANGELOG.md',
  },
};
export const { links } = release;
