import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { SidebarProject } from '../../state/types.js';
import { ONBOARDING_STORAGE_KEY, Onboarding, loadOnboardingDismissed } from './Onboarding.js';

vi.mock('../../lib/project-dialog.js', () => ({
  pickProjectFolder: vi.fn().mockResolvedValue('/picked'),
}));

const project: SidebarProject = {
  path: '/proj',
  name: 'proj',
  sessionCount: 1,
  lastOpenedAt: 0,
};

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    projects: [],
    model: null,
    id: null,
    error: null,
    startSession: vi.fn().mockImplementation(async () => {
      useAppStore.setState({ id: 's-new' });
    }),
  });
});

describe('Onboarding', () => {
  it('shows the welcome step when there are no projects and it was not dismissed', () => {
    render(<Onboarding />);
    expect(screen.getByRole('dialog', { name: 'Welcome to Helion' })).toBeDefined();
    expect(screen.getByText('Build with Helion.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeDefined();
  });

  it('renders nothing when previously dismissed', () => {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ dismissed: true, at: 1 }));
    render(<Onboarding />);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
  });

  it('renders nothing when a project exists', () => {
    useAppStore.setState({ projects: [project] });
    render(<Onboarding />);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
  });

  it('allows manual setup after dismissal and starts with the chosen model', async () => {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ dismissed: true, at: 1 }));
    useAppStore.setState({ activeOverlay: 'onboarding' });
    render(<Onboarding />);
    fireEvent.change(screen.getByLabelText('Model ID (optional)'), {
      target: { value: ' custom-model ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open project' }));
    await waitFor(() =>
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/picked', 'custom-model'),
    );
    await waitFor(() => expect(useAppStore.getState().activeOverlay).toBeNull());
  });

  it('advances to the project step', () => {
    render(<Onboarding />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Choose your first project')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
  });

  it('Skip for now persists the dismissal flag', () => {
    render(<Onboarding />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(loadOnboardingDismissed().dismissed).toBe(true);
    expect(useAppStore.getState().projects).toEqual([]);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).not.toBeNull();
  });

  it('starts a session from the project step and dismisses', async () => {
    render(<Onboarding />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open project' }));
    await waitFor(() => {
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/picked');
    });
    await waitFor(() => {
      expect(loadOnboardingDismissed().dismissed).toBe(true);
    });
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
  });

  it('persists dismissal when a project appears', () => {
    render(<Onboarding />);
    act(() => {
      useAppStore.setState({ projects: [project] });
    });
    expect(loadOnboardingDismissed().dismissed).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
  });

  it('Escape dismisses onboarding', () => {
    render(<Onboarding />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(loadOnboardingDismissed().dismissed).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).toBeNull();
  });

  it('shows an inline error and stays open when startSession fails', async () => {
    useAppStore.setState({
      startSession: vi.fn().mockImplementation(async () => {
        useAppStore.setState({ error: 'folder not allowed' });
      }),
    });
    render(<Onboarding />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open project' }));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-error').textContent).toContain('folder not allowed');
    });
    expect(screen.queryByRole('dialog', { name: 'Welcome to Helion' })).not.toBeNull();
    expect(loadOnboardingDismissed().dismissed).toBe(false);
  });

  it('shows a generic inline error when startSession fails without a store error', async () => {
    useAppStore.setState({
      startSession: vi.fn().mockResolvedValue(undefined),
    });
    render(<Onboarding />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open project' }));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-error').textContent).toContain(
        'Helion could not start a session in that folder.',
      );
    });
    expect(loadOnboardingDismissed().dismissed).toBe(false);
  });
});
