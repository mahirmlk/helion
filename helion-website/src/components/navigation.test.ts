import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { Footer } from './footer';
import { Navigation } from './navigation';
import { CTASection } from './sections/cta';
import Home from '../app/page';
import { ProvidersSection } from './sections/providers';
import { HeroSection } from './sections/hero';
import { release, repo } from '../lib/product';

afterEach(() => vi.unstubAllGlobals());

async function renderHome() {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  return renderToStaticMarkup(await Home());
}

it('keeps the illustrations in the hero and closing scene', () => {
  expect(renderToStaticMarkup(createElement(HeroSection))).toContain('%2Fblue-arch-landscape.png');
  expect(renderToStaticMarkup(createElement(CTASection))).not.toContain('mountain-landscape');
  const footer = renderToStaticMarkup(createElement(Footer));
  expect(footer).toContain('class="footer-landscape"');
  expect(footer).toContain('%2Fmountain-landscape.png');
});

it('renders a readable original search, proposed fix and deep links before hydration', async () => {
  const html = await renderHome();
  expect(html).not.toContain('class="sun"');
  expect(html).toContain('London, Lisbon, Tokyo');
  expect(html.replace(/<[^>]+>/g, '')).toContain('if (!term) return []');
  for (const id of [
    'cli',
    'demo',
    'desktop',
    'result',
    'features',
    'models',
    'get-started',
    'start',
    'start-cli',
    'start-desktop',
    'faq',
    'docs',
  ]) {
    expect(html).toContain('id="' + id + '"');
  }
});

it('offers both product pages in the header and footer', () => {
  for (const section of [Navigation, Footer]) {
    const html = renderToStaticMarkup(createElement(section));
    expect(html).toContain('href="/product/cli"');
    expect(html).toContain('href="/product/desktop"');
    expect(html).not.toContain('href="#"');
  }
});

it('links to the setup section and prioritizes the current product', () => {
  expect(renderToStaticMarkup(createElement(Navigation))).toContain('href="#start"');
  for (const initial of ['Desktop', 'CLI'] as const) {
    const html = renderToStaticMarkup(createElement(CTASection, { initial }));
    expect(html).toContain('id="get-started"');
    expect(html).toContain('data-default="' + initial + '"');
    expect(html).not.toMatch(/git clone|bun run|scripts\/pack-cli|tauri:dev/);
    expect(html).toContain('aria-label="Package manager"');
    expect(html).toContain('aria-label="Desktop platform"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('Copy command');
    for (const item of ['pnpm', 'yarn', 'npm', 'bun', 'Windows', 'macOS', 'Linux']) {
      expect(html).toContain('>' + item + '</button>');
    }
  }
});

it('keeps one accessible set of providers and real endpoint examples', async () => {
  const html = await renderHome();
  expect(html).not.toContain('Sample project · No setup required');
  const marquee = renderToStaticMarkup(createElement(ProvidersSection));
  expect(marquee).not.toMatch(/Works with|Model setup|<button|<input|<a /);
  expect(marquee).toContain('<ul aria-hidden="true">');
  expect(marquee.match(/\/icons\/openai.svg/g)).toHaveLength(2);
  expect(renderToStaticMarkup(createElement(HeroSection))).not.toContain('Developer preview');
  expect(html).toContain('http://127.0.0.1:11434/v1');
  expect(html).toContain('https://api.anthropic.com');
});

it('offers unsigned CI artifacts and no speculative downloads on GitHub errors', async () => {
  for (const fetcher of [
    async () => new Response(null, { status: 404 }),
    async () => { throw new Error('offline'); },
  ]) {
    vi.stubGlobal('fetch', fetcher);
    const html = renderToStaticMarkup(await Home());
    expect(html).toContain(release.links.staging);
    expect(html).toContain('EXE / MSI');
    expect(html).toContain('DMG');
    expect(html).toContain('DEB');
    expect(html).toContain('Unsigned CI build');
    expect(html).toContain('pnpm add -g ./helion-cli-windows-x64.tgz');
    expect(html).not.toContain('releases/download/');
  }
});

it('labels the separate unsigned preview when the signed release is unavailable', async () => {
  const base = repo + '/releases/download/' + release.previewTag + '/';
  const preview = {
    tag_name: release.previewTag, prerelease: true, published_at: '2026-12-29', draft: false,
    assets: ['Helion-setup.exe', 'SHA256SUMS', 'helion-cli-windows-x64.tgz'].map(name => ({
      name, state: 'uploaded', size: 2048, browser_download_url: base + name,
    })),
  };
  vi.stubGlobal('fetch', async (url: string) => url.endsWith(release.previewTag)
    ? Response.json(preview) : new Response(null, { status: 404 }));
  const html = renderToStaticMarkup(await Home());
  expect(html).toContain('Unsigned developer preview');
  expect(html).toContain(base + 'Helion-setup.exe');
  expect(html).toContain('pnpm add -g ' + base + 'helion-cli-windows-x64.tgz');
  preview.prerelease = false;
  expect(renderToStaticMarkup(await Home())).not.toContain(base);
});

it('renders published installers, archives, checksums and copyable platform commands', async () => {
  const base = repo + '/releases/download/' + release.version + '/';
  const packages = ['windows-x64', 'macos-arm64', 'linux-x64'].map((os) => 'helion-cli-' + os + '.tgz');
  const files = [
    'Helion-setup.exe', 'Helion.msi', 'Helion.dmg', 'helion.deb', 'SHA256SUMS',
    'helion-cli-windows-x64.zip', 'helion-cli-macos.zip', 'helion-cli-linux-x64.tar.gz',
  ];
  const data = {
    tag_name: release.version,
    prerelease: false,
    draft: false,
    published_at: '2026-12-28T00:00:00Z',
    assets: [...files, ...packages].map((name) => ({
      name, browser_download_url: base + name, state: 'uploaded', size: 1024,
    })),
  };
  vi.stubGlobal('fetch', async () => Response.json(data));
  const html = renderToStaticMarkup(await Home());
  for (const file of files.slice(0, 6)) expect(html).toContain('href="' + base + file + '"');
  expect(html).toContain('pnpm add -g ' + base + packages[0]);
  expect(html).not.toContain('Unsigned CI build');
  expect(html).not.toContain('Pre-release');
  for (const invalid of [
    { prerelease: true },
    { draft: true },
    { tag_name: 'v1.1.0' },
    { assets: data.assets.filter((asset) => asset.name !== 'SHA256SUMS') },
    { assets: data.assets.map((asset) => ({ ...asset, browser_download_url: 'https://example.org/' + asset.name })) },
  ]) {
    vi.stubGlobal('fetch', async () => Response.json({ ...data, ...invalid }));
    expect(renderToStaticMarkup(await Home())).not.toContain('releases/download/');
  }
});
