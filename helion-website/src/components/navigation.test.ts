import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Footer } from './footer';
import { Navigation } from './navigation';
import { CTASection } from './sections/cta';
import Home from '../app/page';
import { ProvidersSection } from './sections/providers';
import { HeroSection } from './sections/hero';

it('keeps the illustrations in the hero and closing scene', () => {
  expect(renderToStaticMarkup(createElement(HeroSection))).toContain('%2Fblue-arch-landscape.png');
  expect(renderToStaticMarkup(createElement(CTASection))).not.toContain('mountain-landscape');
  const footer = renderToStaticMarkup(createElement(Footer));
  expect(footer).toContain('class="footer-landscape"');
  expect(footer).toContain('%2Fmountain-landscape.png');
});

it('renders a readable original search, proposed fix and deep links before hydration', () => {
  const html = renderToStaticMarkup(createElement(Home));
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
    expect(html.replace(/<[^>]+>/g, '')).toContain('bun run build:cli');
    expect(html).toContain('tauri:dev');
  }
});

it('keeps one accessible set of providers and real endpoint examples', () => {
  const html = renderToStaticMarkup(createElement(Home));
  expect(html).not.toContain('Sample project · No setup required');
  const marquee = renderToStaticMarkup(createElement(ProvidersSection));
  expect(marquee).not.toMatch(/Works with|Model setup|<button|<input|<a /);
  expect(marquee).toContain('<ul aria-hidden="true">');
  expect(marquee.match(/\/icons\/openai.svg/g)).toHaveLength(2);
  expect(renderToStaticMarkup(createElement(HeroSection))).not.toContain('Developer preview');
  expect(html).toContain('http://127.0.0.1:11434/v1');
  expect(html).toContain('https://api.anthropic.com');
});
