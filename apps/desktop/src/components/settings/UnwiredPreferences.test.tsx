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

/**
 * Settings honesty contract (HELION_SHIP §8): controls the runtime does
 * not honor are not presented at all — no disabled toggles/selects
 * pretending to be policy. Pages show effective state and summaries.
 */
describe('honest settings surfaces', () => {
  it('presents no tool toggles (availability is permissions + sandbox)', () => {
    render(<ToolsPage />);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText('Permissions + sandbox')).toBeTruthy();
  });

  it('presents no notification toggles (in-app only, stated plainly)', () => {
    render(<NotificationsPage />);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText(/Operating-system notifications are not sent/)).toBeTruthy();
  });

  it('presents no reasoning-effort control (not honored by sessions)', () => {
    render(<ModelsPage />);
    expect(screen.queryByRole('radiogroup', { name: 'Reasoning effort' })).toBeNull();
    expect(screen.getAllByText(/Auxiliary tasks|main model/i).length).toBeGreaterThan(0);
  });

  it('keeps file-tree exclusions available with their exact scope', () => {
    render(<WorkspacePage />);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText(/Hides entries in Files only/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('never accepts provider credentials in the desktop', () => {
    render(<ProvidersPage />);
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Test' })).toBeNull();
    expect(screen.getByText(/Keys are never entered or stored by this desktop form/)).toBeTruthy();
  });
});
