import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadString } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { THEME_STORAGE_KEY } from '../../state/theme.js';
import { AppearancePage } from './AppearancePage.js';

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
  useAppStore.setState({ density: 'comfortable', prefs: {} });
  document.documentElement.dataset.density = '';
  document.documentElement.dataset.motion = '';
  document.documentElement.style.removeProperty('--user-font-scale');
});

afterEach(() => cleanup());

describe('AppearancePage', () => {
  it('theme radio calls setThemeSetting and persists the theme', () => {
    render(<AppearancePage />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const dark = Array.from(group.querySelectorAll('button')).find((b) => b.textContent === 'Dark');
    expect(dark).toBeDefined();
    if (dark) fireEvent.click(dark);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(loadString(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('density change persists via the slice and applies the data-density attribute', () => {
    render(<AppearancePage />);
    const group = screen.getByRole('radiogroup', { name: 'Density' });
    const compact = Array.from(group.querySelectorAll('button')).find(
      (b) => b.textContent === 'Compact',
    );
    if (compact) fireEvent.click(compact);
    expect(useAppStore.getState().density).toBe('compact');
    expect(document.documentElement.dataset.density).toBe('compact');
  });

  it('font-size slider persists the scale and applies --user-font-scale', () => {
    render(<AppearancePage />);
    const slider = screen.getByRole('slider', { name: 'Font size' });
    fireEvent.change(slider, { target: { value: '1.1' } });
    expect(useAppStore.getState().prefs.fontScale).toBe(1.1);
    expect(document.documentElement.style.getPropertyValue('--user-font-scale')).toBe('1.1');
  });

  it('accent swatch selection persists the preset', () => {
    render(<AppearancePage />);
    const group = screen.getByRole('radiogroup', { name: 'Accent color' });
    const ocean = Array.from(group.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Ocean accent',
    );
    if (ocean) fireEvent.click(ocean);
    expect(useAppStore.getState().prefs.accent).toBe('ocean');
  });

  it('presents no layout-persistence toggles (panel sizes restore automatically)', () => {
    render(<AppearancePage />);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText('Automatic')).toBeTruthy();
  });

  it('defaults fresh profiles to the dark theme', () => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    render(<AppearancePage />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const dark = Array.from(group.querySelectorAll('button')).find((b) => b.textContent === 'Dark');
    expect(dark?.getAttribute('aria-checked')).toBe('true');
  });
});
