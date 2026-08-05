import { describe, expect, it } from 'vitest';
import {
  blackboxDark,
  createThemeRegistry,
  dracula,
  nord,
  opencodeDark,
  toCliTheme,
  tokyoNight,
} from '../src/theme.js';

describe('theme registry', () => {
  it('lists all built-in themes', () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark, blackboxDark, dracula, nord, tokyoNight],
      defaultThemeId: 'opencode-dark',
    });
    expect(registry.list().map((t) => t.id)).toEqual([
      'opencode-dark',
      'blackbox-dark',
      'dracula',
      'nord',
      'tokyo-night',
    ]);
  });

  it('defaults to the requested default theme', () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark, blackboxDark],
      defaultThemeId: 'blackbox-dark',
    });
    expect(registry.currentId()).toBe('blackbox-dark');
    expect(registry.current().id).toBe('blackbox-dark');
  });

  it('switches themes', () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark, blackboxDark],
      defaultThemeId: 'opencode-dark',
    });
    registry.set('blackbox-dark');
    expect(registry.currentId()).toBe('blackbox-dark');
  });

  it('throws when switching to an unknown theme', () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark],
      defaultThemeId: 'opencode-dark',
    });
    expect(() => registry.set('missing')).toThrow('unknown theme: missing');
  });

  it('loads a saved theme id from storage', async () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark, blackboxDark],
      defaultThemeId: 'opencode-dark',
      storage: {
        async load() {
          return { currentThemeId: 'blackbox-dark' };
        },
        async save() {},
      },
    });
    await registry.load();
    expect(registry.currentId()).toBe('blackbox-dark');
  });

  it('falls back to default when saved theme is unknown', async () => {
    const registry = createThemeRegistry({
      themes: [opencodeDark, blackboxDark],
      defaultThemeId: 'opencode-dark',
      storage: {
        async load() {
          return { currentThemeId: 'missing' };
        },
        async save() {},
      },
    });
    await registry.load();
    expect(registry.currentId()).toBe('opencode-dark');
  });
});

describe('toCliTheme', () => {
  it('produces callable color functions', () => {
    const cli = toCliTheme(opencodeDark);
    expect(cli.brand('x')).toContain('x');
    expect(cli.user('x')).toContain('x');
    expect(cli.error('x')).toContain('x');
  });

  it('preserves tags and spinners', () => {
    const cli = toCliTheme(opencodeDark);
    expect(cli.userTag).toBeTruthy();
    expect(cli.assistantTag).toBeTruthy();
    expect(cli.toolTag).toBeTruthy();
    expect(cli.modelTag).toBeTruthy();
    expect(cli.spinners.length).toBeGreaterThan(0);
  });
});
