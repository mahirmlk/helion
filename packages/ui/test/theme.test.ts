import { describe, expect, it } from 'vitest';
import {
  blackboxDark,
  createThemeRegistry,
  dracula,
  helionDark,
  nord,
  toCliTheme,
  tokyoNight,
} from '../src/theme.js';

describe('theme registry', () => {
  it('lists all built-in themes', () => {
    const registry = createThemeRegistry({
      themes: [helionDark, blackboxDark, dracula, nord, tokyoNight],
      defaultThemeId: 'helion-dark',
    });
    expect(registry.list().map((t) => t.id)).toEqual([
      'helion-dark',
      'blackbox-dark',
      'dracula',
      'nord',
      'tokyo-night',
    ]);
  });

  it('defaults to the requested default theme', () => {
    const registry = createThemeRegistry({
      themes: [helionDark, blackboxDark],
      defaultThemeId: 'blackbox-dark',
    });
    expect(registry.currentId()).toBe('blackbox-dark');
    expect(registry.current().id).toBe('blackbox-dark');
  });

  it('switches themes', () => {
    const registry = createThemeRegistry({
      themes: [helionDark, blackboxDark],
      defaultThemeId: 'helion-dark',
    });
    registry.set('blackbox-dark');
    expect(registry.currentId()).toBe('blackbox-dark');
  });

  it('throws when switching to an unknown theme', () => {
    const registry = createThemeRegistry({
      themes: [helionDark],
      defaultThemeId: 'helion-dark',
    });
    expect(() => registry.set('missing')).toThrow('unknown theme: missing');
  });

  it('throws a clear error when no themes are registered', () => {
    const registry = createThemeRegistry();
    expect(() => registry.current()).toThrow('no themes registered');
  });

  it('loads a saved theme id from storage', async () => {
    const registry = createThemeRegistry({
      themes: [helionDark, blackboxDark],
      defaultThemeId: 'helion-dark',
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
      themes: [helionDark, blackboxDark],
      defaultThemeId: 'helion-dark',
      storage: {
        async load() {
          return { currentThemeId: 'missing' };
        },
        async save() {},
      },
    });
    await registry.load();
    expect(registry.currentId()).toBe('helion-dark');
  });
});

describe('toCliTheme', () => {
  it('produces callable color functions', () => {
    const cli = toCliTheme(helionDark);
    expect(cli.brand('x')).toContain('x');
    expect(cli.user('x')).toContain('x');
    expect(cli.error('x')).toContain('x');
  });

  it('preserves tags and spinners', () => {
    const cli = toCliTheme(helionDark);
    expect(cli.userTag).toBeTruthy();
    expect(cli.assistantTag).toBeTruthy();
    expect(cli.toolTag).toBeTruthy();
    expect(cli.modelTag).toBeTruthy();
    expect(cli.spinners.length).toBeGreaterThan(0);
  });

  it('exposes every theme color role as a callable', () => {
    const cli = toCliTheme(helionDark);
    for (const key of Object.keys(helionDark.colors)) {
      const fn = cli[key as keyof typeof cli];
      expect(typeof fn, `CliTheme.${key} is missing`).toBe('function');
      expect((fn as (s: string) => string)('x')).toContain('x');
    }
  });

  it('maps panel, footer and text roles from the theme', () => {
    const cli = toCliTheme(helionDark);
    expect(typeof cli.panelBg).toBe('function');
    expect(typeof cli.panelBorder).toBe('function');
    expect(typeof cli.panelHighlight).toBe('function');
    expect(typeof cli.footerBg).toBe('function');
    expect(typeof cli.footerFg).toBe('function');
    expect(typeof cli.footerAccent).toBe('function');
    expect(typeof cli.textPrimary).toBe('function');
    expect(typeof cli.textSecondary).toBe('function');
    expect(typeof cli.textMuted).toBe('function');
  });
});

describe('theme color sets', () => {
  it('all built-in themes define the same color key set (drift guard)', () => {
    const themes = [helionDark, blackboxDark, dracula, nord, tokyoNight];
    const expected = Object.keys(helionDark.colors).sort();
    for (const theme of themes) {
      expect(Object.keys(theme.colors).sort(), `theme ${theme.id}`).toEqual(expected);
    }
  });
});
