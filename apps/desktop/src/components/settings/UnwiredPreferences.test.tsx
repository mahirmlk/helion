import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { ModelsPage } from './ModelsPage.js';
import { NotificationsPage } from './NotificationsPage.js';
import { ProvidersPage } from './ProvidersPage.js';
import { ToolsPage } from './ToolsPage.js';
import { WorkspacePage } from './WorkspacePage.js';

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({ prefs: {}, tools: [], projects: [], ignoredPaths: [] });
});

afterEach(() => cleanup());

describe('unwired settings', () => {
  it('disables tool controls that are not enforced by sessions', () => {
    render(<ToolsPage />);

    expect(
      screen.getAllByRole('switch').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(
      screen.getByText('These preferences are not applied by the session runtime yet.'),
    ).toBeTruthy();
  });

  it('disables notification controls until delivery is implemented', () => {
    render(<NotificationsPage />);

    expect(
      screen.getAllByRole('switch').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(
      screen.getByText(
        'Notification delivery is not implemented; these saved preferences do not affect toasts.',
      ),
    ).toBeTruthy();
  });

  it('disables reasoning effort controls until sessions apply them', () => {
    render(<ModelsPage />);

    expect(
      screen.getAllByRole('radio').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
  });

  it('disables workspace preferences while keeping file-tree exclusions available', () => {
    render(<WorkspacePage />);

    expect(
      screen.getAllByRole('combobox').every((control) => (control as HTMLSelectElement).disabled),
    ).toBe(true);
    expect(
      screen.getAllByRole('switch').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(
      screen.getByText(/Agent access still follows the configured permission rules/),
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('does not accept provider credentials that sessions cannot use', () => {
    render(<ProvidersPage />);

    expect(
      screen
        .getAllByRole('button', { name: 'Connect' })
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(screen.getByText(/Provider keys entered here are not used by sessions/)).toBeTruthy();
  });
});
