import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  getThemeSetting,
  loadThemeSetting,
  resolveTheme,
  setThemeSetting,
  subscribeToTheme,
} from './theme.js';

describe('resolveTheme', () => {
  it('resolves light directly', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('light', false)).toBe('light');
  });

  it('resolves dark directly', () => {
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('resolves system from the OS preference', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('applyTheme', () => {
  beforeEach(() => {
    delete document.documentElement.dataset.theme;
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  });

  it('sets data-theme on the document root', () => {
    applyTheme('dark', false);
    expect(document.documentElement.dataset.theme).toBe('dark');
    applyTheme('light', false);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('resolves system against the OS preference', () => {
    applyTheme('system', true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    applyTheme('system', false);
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('theme setting persistence', () => {
  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    delete document.documentElement.dataset.theme;
    setThemeSetting('light');
  });

  it('defaults to light', () => {
    expect(loadThemeSetting()).toBe('light');
    expect(getThemeSetting()).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('persists and applies the chosen theme', () => {
    setThemeSetting('dark');
    expect(loadThemeSetting()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemeSetting('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('round-trips through storage', () => {
    setThemeSetting('system');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    expect(loadThemeSetting()).toBe('system');
  });
});

class FakeMediaQueryList extends EventTarget {
  matches: boolean;
  media = '(prefers-color-scheme: dark)';
  onchange: ((this: MediaQueryList, ev: MediaQueryListEvent) => unknown) | null = null;

  constructor(matches: boolean) {
    super();
    this.matches = matches;
  }

  addListener(
    listener: ((this: FakeMediaQueryList, ev: MediaQueryListEvent) => unknown) | null,
  ): void {
    if (listener) super.addEventListener('change', listener as EventListener);
  }

  removeListener(
    listener: ((this: FakeMediaQueryList, ev: MediaQueryListEvent) => unknown) | null,
  ): void {
    if (listener) super.removeEventListener('change', listener as EventListener);
  }
}

describe('system theme tracking', () => {
  const originalMatchMedia = window.matchMedia;
  let fake: FakeMediaQueryList;

  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    delete document.documentElement.dataset.theme;
    fake = new FakeMediaQueryList(false);
    window.matchMedia = () => fake;
    setThemeSetting('light');
  });

  afterEach(() => {
    setThemeSetting('light');
    window.matchMedia = originalMatchMedia;
  });

  it('applies the resolved theme when set to system', () => {
    setThemeSetting('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    fake.matches = true;
    fake.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemeSetting('dark');
  });

  it('re-applies and notifies subscribers when the OS preference changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToTheme(listener);
    setThemeSetting('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    fake.matches = true;
    fake.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(listener).toHaveBeenCalledWith('system');
    unsubscribe();
  });

  it('stops tracking the OS preference after switching away from system', () => {
    setThemeSetting('system');
    setThemeSetting('light');
    fake.matches = true;
    fake.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
