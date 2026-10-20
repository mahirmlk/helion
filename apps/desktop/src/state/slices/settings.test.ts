import { beforeEach, describe, expect, it } from 'vitest';
import { loadString, saveString } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { loadPersistedSettings } from './settings.js';

const STORAGE_KEY = 'helion.settings.v1';

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({ density: 'comfortable', prefs: {}, ignoredPaths: [] });
});

describe('settings slice persistence', () => {
  it('setDensity persists the density to storage', () => {
    useAppStore.getState().setDensity('compact');
    expect(useAppStore.getState().density).toBe('compact');
    const raw = loadString(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({ density: 'compact' });
  });

  it('setPref persists arbitrary preferences and clearPref removes them', () => {
    useAppStore.getState().setPref('reasoning', 'high');
    useAppStore.getState().setPref('telemetry', false);
    expect(useAppStore.getState().prefs.reasoning).toBe('high');
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as {
      prefs: Record<string, unknown>;
    };
    expect(stored.prefs.reasoning).toBe('high');
    expect(stored.prefs.telemetry).toBe(false);

    useAppStore.getState().clearPref('reasoning');
    expect(useAppStore.getState().prefs.reasoning).toBeUndefined();
  });

  it('clearPrefs removes only keys with the given prefix', () => {
    useAppStore.getState().setPref('perm:files', 'always-deny');
    useAppStore.getState().setPref('perm:network', 'ask');
    useAppStore.getState().setPref('reasoning', 'low');
    useAppStore.getState().clearPrefs('perm:');
    expect(useAppStore.getState().prefs['perm:files']).toBeUndefined();
    expect(useAppStore.getState().prefs['perm:network']).toBeUndefined();
    expect(useAppStore.getState().prefs.reasoning).toBe('low');
  });

  it('ignored paths persist as a list', () => {
    useAppStore.getState().setIgnoredPaths(['dist', 'node_modules']);
    expect(useAppStore.getState().ignoredPaths).toEqual(['dist', 'node_modules']);
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as {
      ignoredPaths: string[];
    };
    expect(stored.ignoredPaths).toEqual(['dist', 'node_modules']);
  });

  it('loadPersistedSettings sanitizes invalid payloads', () => {
    saveString(
      STORAGE_KEY,
      JSON.stringify({
        density: 'bogus',
        prefs: { good: 'yes', bad: { nested: true }, alsoBad: [] },
        ignoredPaths: ['ok', 42, null],
      }),
    );
    const loaded = loadPersistedSettings();
    expect(loaded.density).toBe('comfortable');
    expect(loaded.prefs).toEqual({ good: 'yes' });
    expect(loaded.ignoredPaths).toEqual(['ok']);
  });

  it('resetPreferences restores defaults and persists them', () => {
    useAppStore.getState().setPref('reasoning', 'high');
    useAppStore.getState().setDensity('spacious');
    useAppStore.getState().resetPreferences();
    expect(useAppStore.getState().density).toBe('comfortable');
    expect(useAppStore.getState().prefs).toEqual({});
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as { density: string };
    expect(stored.density).toBe('comfortable');
  });
});
