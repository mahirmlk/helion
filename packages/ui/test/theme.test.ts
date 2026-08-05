import { describe, expect, it } from 'vitest';
import {
  blackboxDark,
  createThemeRegistry,
  dracula,
  nord,
  legacyDark,
  toCliTheme,
  tokyoNight,
} from '../src/theme.js';

describe('theme registry', () => {
  it('lists all built-in themes', () => {
    const registry = createThemeRegistry({
      themes: [legacyDark, blackboxDark, dracula, nord, tokyoNight],
      defaultThemeId: 'legacy-dark',
    });
    expect(registry.list().map((t) => t.id)).toEqual([
      'legacy-dark',
      'blackbox-dark',
      'dracula',
      'nord',
      'tokyo-night',
    ]);
  });

  it('defaults to the requested default theme', () => {
    const registry = createThemeRegistry({
      themes: [legacyDark, blackboxDark],
      defaultThemeId: 'blackbox-dark',
    });
    expect(registry.currentId()).toBe('blackbox-dark');
    expect(registry.current().id).toBe('blackbox-dark');
  });

  it('switches themes', () => {
    const registry = createThemeRegistry({
      themes: [legacyDark, blackboxDark],
      defaultThemeId: 'legacy-dark',
    });
    registry.set('blackbox-dark');
    expect(registry.currentId()).toBe('blackbox-dark');
  });

  it('throws when switching to an unknown theme', () => {
    const registry = createThemeRegistry({
      themes: [legacyDark],
      defaultThemeId: 'legacy-dark',
    });
    expect(() => registry.set('missing')).toThrow('unknown theme: missing');
  });

  it('loads a saved theme id from storage', async () => {
    const registry = createThemeRegistry({
      themes: [legacyDark, blackboxDark],
      defaultThemeId: 'legacy-dark',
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
      themes: [legacyDark, blackboxDark],
      defaultThemeId: 'legacy-dark',
      storage: {
        async load() {
          return { currentThemeId: 'missing' };
        },
        async save() {},
      },
    });
    await registry.load();
    expect(registry.currentId()).toBe('legacy-dark');
  });
});

describe('toCliTheme', () => {
  it('produces callable color functions', () => {
    const cli = toCliTheme(legacyDark);
    expect(cli.brand('x')).toContain('x');
    expect(cli.user('x')).toContain('x');
    expect(cli.error('x')).toContain('x');
  });

  it('preserves tags and spinners', () => {
    const cli = toCliTheme(legacyDark);
    expect(cli.userTag).toBeTruthy();
    expect(cli.assistantTag).toBeTruthy();
    expect(cli.toolTag).toBeTruthy();
    expect(cli.modelTag).toBeTruthy();
    expect(cli.spinners.length).toBeGreaterThan(0);
  });
});
