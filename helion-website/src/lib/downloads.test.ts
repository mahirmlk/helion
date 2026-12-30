import { expect, it } from 'vitest';
import { installCommand, managers, parseDownloads, platforms } from './downloads';
import { release, repo } from './product';

it('uses the package in the current folder for staging builds', () => {
  expect(Object.keys(managers)).toEqual(['pnpm', 'yarn', 'npm', 'bun']);
  for (const { package: file } of platforms) {
    expect(installCommand('pnpm', file)).toBe('pnpm add -g ./' + file);
    expect(installCommand('npm', file)).toBe('npm install -g ./' + file);
    expect(installCommand('yarn', file)).toBe('yarn global add "$PWD/' + file + '"');
    expect(installCommand('bun', file)).toBe('bun add -g "$PWD/' + file + '"');
  }
});

it('selects the published package and native archive for each platform', () => {
  const base = repo + '/releases/download/' + release.version + '/';
  const names = ['SHA256SUMS', ...platforms.flatMap((item) => [item.package, item.archive])];
  const downloads = parseDownloads({
    tag_name: release.version,
    prerelease: false,
    draft: false,
    published_at: '2026-12-28T00:00:00Z',
    assets: names.map((name) => ({
      name, browser_download_url: base + name, state: 'uploaded', size: 1024,
    })),
  });
  for (const item of platforms) {
    const build = downloads?.builds.find((entry) => entry.os === item.os);
    expect(build?.archive).toBe(base + item.archive);
    for (const manager of ['pnpm', 'yarn', 'npm', 'bun'] as const) {
      expect(installCommand(manager, item.package, build?.package))
        .toBe(managers[manager] + ' ' + base + item.package);
    }
  }
});
