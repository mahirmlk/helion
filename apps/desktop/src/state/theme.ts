import { loadString, saveString } from '../lib/persist.js';

export type ThemeSetting = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'helion.theme';

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): 'light' | 'dark' {
  if (setting === 'system') return prefersDark ? 'dark' : 'light';
  return setting;
}

export function systemPrefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

export function loadThemeSetting(): ThemeSetting {
  const raw = loadString(THEME_STORAGE_KEY);
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  // Fresh profiles start dark (desktop design default); stored choices win.
  return 'dark';
}

export function saveThemeSetting(setting: ThemeSetting): void {
  saveString(THEME_STORAGE_KEY, setting);
}

export function applyTheme(setting: ThemeSetting, prefersDark: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolveTheme(setting, prefersDark);
}

type ThemeListener = (setting: ThemeSetting) => void;

const listeners = new Set<ThemeListener>();

let currentSetting: ThemeSetting | null = null;

let mediaQuery: MediaQueryList | null = null;
let mediaListener: ((event: MediaQueryListEvent) => void) | null = null;

function attachSystemListener(): void {
  if (mediaListener !== null || typeof window === 'undefined') return;
  if (typeof window.matchMedia !== 'function') return;
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  mediaQuery = query;
  mediaListener = () => {
    if (currentSetting !== 'system') return;
    applyTheme('system', query.matches);
    for (const listener of listeners) listener(currentSetting);
  };
  query.addEventListener('change', mediaListener);
}

function detachSystemListener(): void {
  if (mediaListener === null || mediaQuery === null) return;
  mediaQuery.removeEventListener('change', mediaListener);
  mediaListener = null;
  mediaQuery = null;
}

function syncSystemListener(): void {
  if (currentSetting === 'system') attachSystemListener();
  else detachSystemListener();
}

export function getThemeSetting(): ThemeSetting {
  if (currentSetting === null) {
    currentSetting = loadThemeSetting();
    applyTheme(currentSetting, systemPrefersDark());
    syncSystemListener();
  }
  return currentSetting;
}

export function setThemeSetting(setting: ThemeSetting): void {
  currentSetting = setting;
  saveThemeSetting(setting);
  applyTheme(setting, systemPrefersDark());
  syncSystemListener();
  for (const listener of listeners) listener(setting);
}

export function subscribeToTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
