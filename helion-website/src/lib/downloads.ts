import { release, repo } from './product';

const platforms = [
  {
    label: 'Windows x64',
    directory: 'windows',
    installers: [['EXE', /-setup\.exe$/i], ['MSI', /\.msi$/i]],
    archive: 'helion-cli-windows-x64.zip',
    package: 'helion-cli-windows-x64.tgz',
  },
  {
    label: 'macOS · Apple silicon',
    directory: 'macos',
    installers: [['DMG', /\.dmg$/i]],
    archive: 'helion-cli-macos.zip',
    package: 'helion-cli-macos-arm64.tgz',
  },
  {
    label: 'Linux x64',
    directory: 'linux',
    installers: [['DEB', /\.deb$/i]],
    archive: 'helion-cli-linux-x64.tar.gz',
    package: 'helion-cli-linux-x64.tgz',
  },
] as const;

export const localPackages = platforms.map((platform) => ({
  label: platform.label,
  package: `./release-cli/${platform.directory}/${platform.package}`,
}));

export const managers = {
  npm: 'npm install -g',
  pnpm: 'pnpm add -g',
  Bun: 'bun add -g',
  'Yarn Classic': 'yarn global add',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

export function parseDownloads(data: unknown) {
  if (!isRecord(data) || data.tag_name !== release.version || data.draft !== false ||
      !data.published_at || !Array.isArray(data.assets)) return null;

  const assets = new Map<string, string>();
  for (const asset of data.assets) {
    if (!isRecord(asset) || asset.state !== 'uploaded' || typeof asset.size !== 'number' ||
        asset.size <= 0 || typeof asset.name !== 'string' || !/^[\w.-]+$/.test(asset.name)) continue;
    const url = `${repo}/releases/download/${release.version}/${asset.name}`;
    if (asset.browser_download_url === url) assets.set(asset.name, url);
  }

  const checksums = assets.get('SHA256SUMS');
  if (!checksums) return null;
  const names = [...assets.keys()];
  const builds = platforms.map((platform) => ({
    label: platform.label,
    installers: platform.installers.flatMap(([format, pattern]) => {
      const matches = names.filter((name) => pattern.test(name));
      return matches.length === 1 ? [{ format, url: assets.get(matches[0]) }] : [];
    }),
    archive: assets.get(platform.archive),
    format: platform.archive.endsWith('.zip') ? 'ZIP' : 'TAR.GZ',
    package: assets.get(platform.package),
  }));
  return { checksums, builds };
}

export type Downloads = ReturnType<typeof parseDownloads>;

export async function getDownloads(): Promise<Downloads> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/mahirmlk/helion/releases/tags/${release.version}`,
      { next: { revalidate: 900 }, signal: AbortSignal.timeout(3000) },
    );
    return response.ok ? parseDownloads(await response.json()) : null;
  } catch {
    return null;
  }
}
