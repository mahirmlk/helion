import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  type CliTheme,
  blackboxDark,
  createThemeRegistry,
  dracula,
  nord,
  opencodeDark,
  toCliTheme,
  tokyoNight,
} from '@helion/ui';
import { defaultConfigDir } from './lib/paths.js';

export type { CliTheme };

export const themeRegistry = createThemeRegistry({
  themes: [opencodeDark, blackboxDark, dracula, nord, tokyoNight],
  defaultThemeId: 'opencode-dark',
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

export let theme: CliTheme = toCliTheme(themeRegistry.current());

export function themeConfigPath(): string {
  return path.join(defaultConfigDir(), 'theme.json');
}

export async function loadTheme(): Promise<void> {
  await themeRegistry.load();
  theme = toCliTheme(themeRegistry.current());
}

export function applyTheme(id: string): void {
  themeRegistry.set(id);
  theme = toCliTheme(themeRegistry.current());
}

export async function saveTheme(): Promise<void> {
  await themeRegistry.save();
}
