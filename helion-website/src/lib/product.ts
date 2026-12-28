export const repo = 'https://github.com/mahirmlk/helion';
const tree = repo + '/blob/main/';
export const docs = tree + 'docs/';
export type Product = 'CLI' | 'Desktop';

const candidate = '5e5e8adcfecaaca4739332eec425377bb332c4ba';
const clone = `git clone ${repo}.git\ncd helion\ngit checkout ${candidate}\nbun install --frozen-lockfile\n`;
export const release = {
  version: 'v0.1.0',
  status: 'Developer preview',
  setup: {
    CLI: clone + 'bun run build:cli',
    Desktop:
      clone + 'bun run --cwd apps/desktop build:sidecar\nbun run --cwd apps/desktop tauri:dev',
  },
  doctor: { Unix: './dist/helion doctor', PowerShell: '.\\dist\\helion.exe doctor' },
  links: {
    quick: docs + 'guide/quick-start.md',
    build: tree + 'README.md#quick-start',
    prerequisites: tree + 'CONTRIBUTING.md',
    desktop: repo + '/tree/main/apps/desktop',
    tauri: 'https://v2.tauri.app/start/prerequisites/',
    desktopGuide: docs + 'desktop/building.md',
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
export const { links, setup } = release;
