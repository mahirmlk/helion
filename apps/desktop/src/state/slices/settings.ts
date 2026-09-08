import type { StateCreator } from 'zustand';
import { loadJson, saveJson } from '../../lib/persist.js';
import type { AppStore } from '../types.js';

export type Density = 'compact' | 'comfortable' | 'spacious';

export type SettingValue = string | number | boolean;

export type SettingsState = {
  density: Density;
  prefs: Record<string, SettingValue>;
  ignoredPaths: string[];
  setDensity(density: Density): void;
  setPref(key: string, value: SettingValue): void;
  clearPref(key: string): void;
  clearPrefs(prefix: string): void;
  setIgnoredPaths(paths: string[]): void;
  resetPreferences(): void;
};

const STORAGE_KEY = 'helion.settings.v1';

type PersistedSettings = {
  density: Density;
  prefs: Record<string, SettingValue>;
  ignoredPaths: string[];
};

const DEFAULT_SETTINGS: PersistedSettings = {
  density: 'comfortable',
  prefs: {},
  ignoredPaths: [],
};

function isDensity(value: unknown): value is Density {
  return value === 'compact' || value === 'comfortable' || value === 'spacious';
}

function isSettingValue(value: unknown): value is SettingValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

export function loadPersistedSettings(): PersistedSettings {
  const raw: unknown = loadJson<unknown>(STORAGE_KEY, DEFAULT_SETTINGS);
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SETTINGS };
  const record = raw as Record<string, unknown>;
  const prefs: Record<string, SettingValue> = {};
  if (typeof record.prefs === 'object' && record.prefs !== null) {
    const rawPrefs = record.prefs as Record<string, unknown>;
    for (const [key, value] of Object.entries(rawPrefs)) {
      if (isSettingValue(value)) prefs[key] = value;
    }
  }
  const ignoredPaths = Array.isArray(record.ignoredPaths)
    ? record.ignoredPaths.filter((entry): entry is string => typeof entry === 'string')
    : [];
  return {
    density: isDensity(record.density) ? record.density : 'comfortable',
    prefs,
    ignoredPaths,
  };
}

function persistSettings(store: AppStore): void {
  saveJson(STORAGE_KEY, {
    density: store.density,
    prefs: store.prefs,
    ignoredPaths: store.ignoredPaths,
  });
}

export const createSettingsSlice: StateCreator<AppStore, [], [], SettingsState> = (set, get) => {
  const initial = loadPersistedSettings();
  return {
    density: initial.density,
    prefs: initial.prefs,
    ignoredPaths: initial.ignoredPaths,

    setDensity(density) {
      set({ density });
      persistSettings(get());
    },

    setPref(key, value) {
      set({ prefs: { ...get().prefs, [key]: value } });
      persistSettings(get());
    },

    clearPref(key) {
      const prefs = { ...get().prefs };
      delete prefs[key];
      set({ prefs });
      persistSettings(get());
    },

    clearPrefs(prefix) {
      const prefs: Record<string, SettingValue> = {};
      for (const [key, value] of Object.entries(get().prefs)) {
        if (!key.startsWith(prefix)) prefs[key] = value;
      }
      set({ prefs });
      persistSettings(get());
    },

    setIgnoredPaths(paths) {
      set({ ignoredPaths: [...paths] });
      persistSettings(get());
    },

    resetPreferences() {
      set({ density: 'comfortable', prefs: {}, ignoredPaths: [] });
      persistSettings(get());
    },
  };
};
