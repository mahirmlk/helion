import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SettingsSection } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import { SettingsSectionColumn, SettingsView } from './SettingsView.js';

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
  it('opens the first search result with Enter and clears the filter with Escape', () => {
    render(<SettingsView />);
    const search = screen.getByLabelText('Search settings sections');
    fireEvent.change(search, { target: { value: 'keyb' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.getByRole('heading', { level: 1, name: 'Keyboard' })).toBeDefined();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Appearance' })).toBeDefined();
  });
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

  it('hides its internal nav when the shell column carries navigation', () => {
    render(<SettingsView externalNav />);
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeDefined();
  });
});

describe('SettingsSectionColumn', () => {
  it('filters sections by search and navigates on click', () => {
    render(<SettingsSectionColumn />);
    const search = screen.getByRole('textbox', { name: 'Search settings sections' });
    fireEvent.change(search, { target: { value: 'privacy' } });
    expect(screen.getByRole('button', { name: 'Privacy' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Models' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    expect(useAppStore.getState().route).toEqual({ name: 'settings', section: 'privacy' });
  });

  it('keeps a back path to chat', () => {
    render(<SettingsSectionColumn />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(useAppStore.getState().route.name).toBe('chat');
  });
});
