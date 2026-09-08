import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadJson, loadString, remove, saveJson, saveString } from './persist.js';

describe('persist', () => {
  beforeEach(() => {
    window.localStorage.clear();
    remove('persist.test.string');
    remove('persist.test.json');
  });

  it('saves and loads strings', () => {
    saveString('persist.test.string', 'hello');
    expect(loadString('persist.test.string')).toBe('hello');
  });

  it('returns null for missing keys', () => {
    expect(loadString('persist.test.missing')).toBeNull();
  });

  it('saves and loads JSON values', () => {
    saveJson('persist.test.json', { theme: 'dark', count: 3 });
    expect(loadJson('persist.test.json', { theme: 'light', count: 0 })).toEqual({
      theme: 'dark',
      count: 3,
    });
  });

  it('returns the fallback for corrupt JSON', () => {
    saveString('persist.test.json', '{not valid json');
    expect(loadJson('persist.test.json', 'fallback')).toBe('fallback');
  });

  it('returns the fallback for missing JSON keys', () => {
    expect(loadJson('persist.test.missing-json', 42)).toBe(42);
  });

  it('removes keys', () => {
    saveString('persist.test.string', 'value');
    remove('persist.test.string');
    expect(loadString('persist.test.string')).toBeNull();
  });

  it('serves writes from memory when storage rejects them', () => {
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      saveString('persist.test.string', 'cached');
      expect(loadString('persist.test.string')).toBe('cached');
    } finally {
      setItem.mockRestore();
    }
  });
});
