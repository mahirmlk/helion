import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SettingsSection } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import { SettingsView } from './SettingsView.js';

const ALL_SECTIONS: SettingsSection[] = [
  'general',
  'appearance',
  'models',
  'providers',
  'agent',
  'tools',
  'permissions',
  'memory',
  'workspace',
  'keyboard',
  'notifications',
  'privacy',
  'advanced',
  'about',
];

const SECTION_HEADINGS: Record<SettingsSection, string> = {
  general: 'General',
  appearance: 'Appearance',
  models: 'Models',
  providers: 'Providers',
  agent: 'Agent',
  tools: 'Tools',
  permissions: 'Permissions',
  memory: 'Memory & Context',
  workspace: 'Workspace',
  keyboard: 'Keyboard',
  notifications: 'Notifications',
  privacy: 'Privacy',
  advanced: 'Advanced',
  about: 'About',
};

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({ route: { name: 'settings', section: 'general' } });
});

afterEach(() => cleanup());

describe('SettingsView', () => {
  it('renders a nav item for all 14 sections', () => {
    render(<SettingsView />);
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    for (const section of ALL_SECTIONS) {
      expect(
        Array.from(nav.querySelectorAll('button')).some(
          (b) => b.textContent === SECTION_HEADINGS[section],
        ),
        `missing nav item for ${section}`,
      ).toBe(true);
    }
  });

  it('switches pages when the navigation slice section changes', () => {
    render(<SettingsView />);
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeDefined();
    act(() => {
      useAppStore.setState({ route: { name: 'settings', section: 'keyboard' } });
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Keyboard' })).toBeDefined();
    act(() => {
      useAppStore.setState({ route: { name: 'settings', section: 'about' } });
    });
    expect(screen.getByRole('heading', { level: 1, name: 'About' })).toBeDefined();
  });

  it('marks the active section with aria-current and navigates on click', () => {
    render(<SettingsView />);
    const appearanceButton = screen.getByRole('button', { name: 'Appearance' });
    expect(appearanceButton.getAttribute('aria-current')).toBeNull();
    fireEvent.click(appearanceButton);
    expect(useAppStore.getState().route).toEqual({ name: 'settings', section: 'appearance' });
    expect(screen.getByRole('button', { name: 'Appearance' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('falls back to General when the route is not settings', () => {
    useAppStore.setState({ route: { name: 'home' } });
    render(<SettingsView />);
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeDefined();
  });
});
