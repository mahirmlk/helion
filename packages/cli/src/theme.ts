import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  type CliTheme,
  blackboxDark,
  createThemeRegistry,
  dracula,
  helionDark,
  nord,
  toCliTheme,
  tokyoNight,
} from '@helion/ui';
import { defaultConfigDir } from './lib/paths.js';
import { supportsTruecolor } from './lib/terminal-colors.js';

export type { CliTheme };

export const themeRegistry = createThemeRegistry({
  themes: [helionDark, blackboxDark, dracula, nord, tokyoNight],
  defaultThemeId: 'helion-dark',
  storage: {
    async load() {
      try {
        const raw = await fsp.readFile(themeConfigPath(), 'utf-8');
        const parsed = JSON.parse(raw) as { currentThemeId?: string };
        if (parsed.currentThemeId) {
          return { currentThemeId: parsed.currentThemeId };
        }
      } catch {
        // missing or corrupt config is fine; fall back to default
      }
      return null;
    },
    async save(state) {
      const dir = path.dirname(themeConfigPath());
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(themeConfigPath(), JSON.stringify(state, null, 2), 'utf-8');
    },
  },
});

function activeTheme(): CliTheme {
  const current = themeRegistry.current();
  const cli = toCliTheme(current);
  if (current.id !== helionDark.id) return cli;
  const rich = supportsTruecolor(process.env);
  const accent = rich ? '#ffc477' : 'yellow';
  return {
    ...cli,
    ink: {
      ...cli.ink,
      accent,
      brand: accent,
      footerAccent: accent,
      panelHighlight: accent,
      ...(rich
        ? {
            textPrimary: '#faf5eb',
            textSecondary: '#dcd6cf',
            textMuted: '#bdb8b4',
            border: '#918076',
            panelBorder: '#918076',
            dim: '#bdb8b4',
            success: '#90d8ac',
            warn: '#ffd892',
            error: '#ff9586',
          }
        : {}),
    },
  };
}

export let theme: CliTheme = activeTheme();

export function themeConfigPath(): string {
  return path.join(defaultConfigDir(), 'theme.json');
}

export async function loadTheme(): Promise<void> {
  await themeRegistry.load();
  theme = activeTheme();
}

export function applyTheme(id: string): void {
  themeRegistry.set(id);
  theme = activeTheme();
}

export async function saveTheme(): Promise<void> {
  await themeRegistry.save();
}
