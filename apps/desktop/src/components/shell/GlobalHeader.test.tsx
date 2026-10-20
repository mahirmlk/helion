import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { GlobalHeader } from './GlobalHeader.js';

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    cwd: '/a',
    id: 's1',
    model: 'test-model',
    running: false,
    error: null,
    pendingPermission: null,
    messages: [],
    sessions: [],
    sessionOverrides: {},
    agentActions: [],
    lastEventLabel: null,
    projects: [
      { path: '/a', name: 'a', sessionCount: 1, lastOpenedAt: 2 },
      { path: '/b', name: 'b', sessionCount: 0, lastOpenedAt: 1 },
    ],
    activeOverlay: null,
  });
});

function spores(): { startSession: ReturnType<typeof vi.fn> } {
  const startSession = vi.fn(async () => undefined);
  useAppStore.setState({ startSession });
  return { startSession };
}

function renderHeader(): void {
  render(
    <GlobalHeader
      appInfo={null}
      sidecar="ready"
      layoutMode="wide"
      onToggleContext={() => undefined}
    />,
  );
}

function openProjectMenu(): void {
  fireEvent.click(screen.getByText('a', { selector: '.header-project' }));
}

describe('GlobalHeader project-switch guard', () => {
  it('switches immediately when no agent is running', async () => {
    const { startSession } = spores();
    renderHeader();
    openProjectMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'b' }));
    await waitFor(() => {
      expect(startSession).toHaveBeenCalledWith('/b');
    });
    expect(screen.queryByText('Switch project?')).toBeNull();
  });

  it('asks for confirmation before switching while the agent is running', async () => {
    const { startSession } = spores();
    useAppStore.setState({ running: true });
    renderHeader();
    openProjectMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'b' }));
    expect(screen.getByText('Switch project?')).toBeDefined();
    expect(screen.getByText('Helion is working in a.')).toBeDefined();
    expect(
      screen.getByText('Switching projects will leave this run in the background.'),
    ).toBeDefined();
    expect(startSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch anyway' }));
    await waitFor(() => {
      expect(startSession).toHaveBeenCalledWith('/b', undefined, true);
    });
  });

  it('stays on the current project when the user chooses Stay', async () => {
    const { startSession } = spores();
    useAppStore.setState({ running: true });
    renderHeader();
    openProjectMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'b' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => {
      expect(screen.queryByText('Switch project?')).toBeNull();
    });
    expect(startSession).not.toHaveBeenCalled();
  });
});

describe('GlobalHeader command center trigger', () => {
  it('opens the command center from the \u2318K button', () => {
    renderHeader();
    fireEvent.click(screen.getByText('\u2318K').closest('.header-command') as HTMLElement);
    expect(useAppStore.getState().activeOverlay).toBe('commandCenter');
  });
});

describe('GlobalHeader model picker', () => {
  function modelSpores(): { switchToModel: ReturnType<typeof vi.fn> } {
    const switchToModel = vi.fn(async () => undefined);
    useAppStore.setState({ switchToModel });
    return { switchToModel };
  }

  it('opens the switch-model dialog from the model menu and calls switchToModel', async () => {
    const { switchToModel } = modelSpores();
    renderHeader();

    fireEvent.click(screen.getByText('test-model', { selector: '.header-model' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch model\u2026' }));

    expect(screen.getByRole('dialog', { name: 'Switch model' })).toBeDefined();
    const input = screen.getByLabelText('Model id');
    fireEvent.change(input, { target: { value: 'claude-opus-4' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(switchToModel).toHaveBeenCalledWith('claude-opus-4');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Switch model' })).toBeNull();
    });
  });

  it('trims the model id before switching', async () => {
    const { switchToModel } = modelSpores();
    renderHeader();
    fireEvent.click(screen.getByText('test-model', { selector: '.header-model' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch model\u2026' }));

    const input = screen.getByLabelText('Model id');
    fireEvent.change(input, { target: { value: '  claude-opus-4  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(switchToModel).toHaveBeenCalledWith('claude-opus-4');
    });
  });

  it('does not switch when the model id is empty', async () => {
    const { switchToModel } = modelSpores();
    renderHeader();
    fireEvent.click(screen.getByText('test-model', { selector: '.header-model' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch model\u2026' }));

    const input = screen.getByLabelText('Model id');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(switchToModel).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Switch model' })).toBeDefined();
  });
});
