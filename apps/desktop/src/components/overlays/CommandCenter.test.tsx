import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEntry } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import { CommandCenter } from './CommandCenter.js';
import { OverlayHost } from './OverlayHost.js';

function session(id: string, title: string): SessionEntry {
  return { id, title, model: 'm', createdAt: 0, updatedAt: 0 };
}

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    activeOverlay: null,
    cwd: '/proj',
    model: 'test-model',
    projects: [{ path: '/proj', name: 'proj', sessionCount: 1, lastOpenedAt: 0 }],
    sessions: [session('s1', 'Fix the auth bug'), session('s2', 'Write docs')],
    sessionOverrides: {},
    tabs: [],
    openFile: null,
    navigate: vi.fn(),
    startSession: vi.fn().mockResolvedValue(undefined),
  });
});

describe('CommandCenter', () => {
  it('opens via the store through OverlayHost', async () => {
    render(<OverlayHost />);
    expect(screen.queryByLabelText('Search Helion')).toBeNull();
    act(() => {
      useAppStore.setState({ activeOverlay: 'commandCenter' });
    });
    expect(await screen.findByLabelText('Search Helion')).toBeDefined();
  });

  it('renders nothing when closed', () => {
    render(<OverlayHost />);
    expect(screen.queryByRole('dialog', { name: 'Command Center' })).toBeNull();
  });

  it('shows command results without a query', () => {
    render(<CommandCenter open />);
    expect(screen.getByText('New session')).toBeDefined();
    expect(screen.getByText('Toggle theme')).toBeDefined();
    expect(screen.getByText('Open settings: general')).toBeDefined();
  });

  it('opens the new session sheet from the New session command', async () => {
    render(
      <>
        <CommandCenter open />
        <OverlayHost />
      </>,
    );
    fireEvent.click(screen.getByText('New session'));
    expect(useAppStore.getState().activeOverlay).toBe('newSession');
    expect(await screen.findByRole('dialog', { name: 'New session' })).toBeDefined();
  });

  it('fuzzy-filters results as you type', () => {
    render(<CommandCenter open />);
    fireEvent.change(screen.getByLabelText('Search Helion'), {
      target: { value: 'auth bug' },
    });
    expect(screen.getByText('Fix the auth bug')).toBeDefined();
    expect(screen.queryByText('Write docs')).toBeNull();
  });

  it('navigates with ArrowDown and runs with Enter', () => {
    render(<CommandCenter open />);
    const input = screen.getByLabelText('Search Helion');
    fireEvent.change(input, { target: { value: 'open files' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'files' });
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('runs the top fuzzy match directly with Enter', () => {
    render(<CommandCenter open />);
    const input = screen.getByLabelText('Search Helion');
    fireEvent.change(input, { target: { value: 'activity' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'activity' });
  });

  it('closes on Escape', async () => {
    useAppStore.setState({ activeOverlay: 'commandCenter' });
    render(<OverlayHost />);
    const input = await screen.findByLabelText('Search Helion');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('closes on overlay click outside the dialog', () => {
    render(<CommandCenter open />);
    fireEvent.mouseDown(screen.getByRole('presentation'));
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('shows sessions group from the workspace slice', () => {
    render(<CommandCenter open />);
    expect(screen.getAllByText('Sessions').length).toBeGreaterThan(0);
    expect(screen.getByText('Fix the auth bug')).toBeDefined();
  });

  it('switches model via the models entry', () => {
    render(<CommandCenter open />);
    fireEvent.click(screen.getByText('Switch model (current: test-model)'));
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({
      name: 'settings',
      section: 'models',
    });
  });

  it('opens a project via fuzzy match', async () => {
    render(<CommandCenter open />);
    const input = screen.getByLabelText('Search Helion');
    fireEvent.change(input, { target: { value: 'switch to proj' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/proj');
    });
  });
});
