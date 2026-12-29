import { release, repo } from './product';

export const platforms = [
  {
    os: 'Windows',
    label: 'Windows x64',
    directory: 'windows',
    installers: [['EXE', /-setup\.exe$/i], ['MSI', /\.msi$/i]],
    archive: 'helion-cli-windows-x64.zip',
    package: 'helion-cli-windows-x64.tgz',
  },
  {
    os: 'macOS',
    label: 'macOS · Apple silicon',
    directory: 'macos',
    installers: [['DMG', /\.dmg$/i]],
    archive: 'helion-cli-macos.zip',
    package: 'helion-cli-macos-arm64.tgz',
  },
  {
    os: 'Linux',
    label: 'Linux x64',
    directory: 'linux',
    installers: [['DEB', /\.deb$/i]],
    archive: 'helion-cli-linux-x64.tar.gz',
    package: 'helion-cli-linux-x64.tgz',
  },
] as const;

export const managers = {
  pnpm: 'pnpm add -g',
  yarn: 'yarn global add',
  npm: 'npm install -g',
  bun: 'bun add -g',
};

export function installCommand(manager: keyof typeof managers, file: string, url?: string) {
  const local = manager === 'yarn' || manager === 'bun' ? `"$PWD/${file}"` : './' + file;
  return managers[manager] + ' ' + (url ?? local);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

export function parseDownloads(data: unknown) {
  if (!isRecord(data) || data.draft !== false || !data.published_at || !Array.isArray(data.assets)) return null;
  const preview = data.tag_name === release.previewTag && data.prerelease === true;
  if (!preview && (data.tag_name !== release.version || data.prerelease !== false)) return null;

  const assets = new Map<string, string>();
  for (const asset of data.assets) {
    if (!isRecord(asset) || asset.state !== 'uploaded' || typeof asset.size !== 'number' ||
        asset.size <= 0 || typeof asset.name !== 'string' || !/^[\w.-]+$/.test(asset.name)) continue;
    const url = `${repo}/releases/download/${data.tag_name}/${asset.name}`;
    if (asset.browser_download_url === url) assets.set(asset.name, url);
  }

  const checksums = assets.get('SHA256SUMS');
  if (!checksums) return null;
  const names = [...assets.keys()];
  const builds = platforms.map((platform) => ({
    os: platform.os,
    installers: platform.installers.flatMap(([format, pattern]) => {
      const matches = names.filter((name) => pattern.test(name));
      return matches.length === 1 ? [{ format, url: assets.get(matches[0]) }] : [];
    }),
    archive: assets.get(platform.archive),
    format: platform.archive.endsWith('.zip') ? 'ZIP' : 'TAR.GZ',
    package: assets.get(platform.package),
  }));
  return { checksums, builds, preview };
}

export type Downloads = ReturnType<typeof parseDownloads>;

export async function getDownloads(): Promise<Downloads> {
  try {
    for (const tag of [release.version, release.previewTag]) {
      const response = await fetch(
        `https://api.github.com/repos/mahirmlk/helion/releases/tags/${tag}`,
        { next: { revalidate: 900 }, signal: AbortSignal.timeout(3000) },
      );
      if (response.status === 404) continue;
      if (!response.ok) return null;
      const data: unknown = await response.json();
      return isRecord(data) && data.tag_name === tag ? parseDownloads(data) : null;
    }
    return null;
  } catch {
    return null;
  }
}
