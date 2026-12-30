import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteSession } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { GlobalHeader } from './GlobalHeader.js';

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/ipc.js')>();
  return {
    ...actual,
    deleteSession: vi.fn(async () => true),
  };
});

const deleteSessionMock = vi.mocked(deleteSession);

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  deleteSessionMock.mockReset();
  deleteSessionMock.mockResolvedValue(true);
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

it('moves through page history in both directions', () => {
  useAppStore.setState({ route: { name: 'projects' }, navPast: [{ name: 'home' }], navFuture: [] });
  renderHeader();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(useAppStore.getState().route.name).toBe('home');
  fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
  expect(useAppStore.getState().route.name).toBe('projects');
});

function renderHeader(): void {
  render(
    <GlobalHeader
      appInfo={null}
      sidecar="ready"
      sessionsOpen
      utilityOpen={false}
      onToggleSessions={() => undefined}
      onToggleUtility={() => undefined}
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
    expect(screen.getByText('Switching projects will stop this run.')).toBeDefined();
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
  it('opens the command center from the centered search field', () => {
    renderHeader();
    fireEvent.click(screen.getByRole('button', { name: 'Search or jump to' }));
    expect(useAppStore.getState().activeOverlay).toBe('commandCenter');
  });

  it('wires the session-list and utility toggles', () => {
    const onToggleSessions = vi.fn();
    const onToggleUtility = vi.fn();
    render(
      <GlobalHeader
        appInfo={null}
        sidecar="ready"
        sessionsOpen
        utilityOpen={false}
        onToggleSessions={onToggleSessions}
        onToggleUtility={onToggleUtility}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle session list' }));
    expect(onToggleSessions).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle utility panel' }));
    expect(onToggleUtility).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    expect(useAppStore.getState().activeOverlay).toBe('newSession');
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

describe('GlobalHeader session delete', () => {
  it('deletes the active session after confirmation and returns home', async () => {
    useAppStore.setState({ id: 's1', messages: [], route: { name: 'chat', sessionId: 's1' } });
    renderHeader();
    const sessionButton = document.querySelector('.header-session') as HTMLElement;
    fireEvent.click(sessionButton);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByRole('dialog', { name: 'Delete session' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/ }));

    await waitFor(() => {
      expect(deleteSessionMock).toHaveBeenCalledWith('/a', 's1');
    });
    await waitFor(() => {
      expect(useAppStore.getState().route).toEqual({ name: 'home' });
    });
  });

  it('keeps the session when the delete is cancelled', async () => {
    useAppStore.setState({ id: 's1', messages: [] });
    renderHeader();
    const sessionButton = document.querySelector('.header-session') as HTMLElement;
    fireEvent.click(sessionButton);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete session' })).toBeNull();
    expect(deleteSessionMock).not.toHaveBeenCalled();
  });

  it('does not offer deletion while the session is running', async () => {
    useAppStore.setState({ id: 's1', running: true });
    renderHeader();
    const sessionButton = document.querySelector('.header-session') as HTMLElement;
    fireEvent.click(sessionButton);
    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete' });
    expect((deleteItem as HTMLButtonElement).disabled).toBe(true);
    expect(deleteSessionMock).not.toHaveBeenCalled();
  });

  it('refreshes sessions and reports when the session was already gone', async () => {
    deleteSessionMock.mockResolvedValue(false);
    const refreshSessions = vi.fn(async () => undefined);
    useAppStore.setState({ id: 's1', messages: [], refreshSessions });
    renderHeader();
    const sessionButton = document.querySelector('.header-session') as HTMLElement;
    fireEvent.click(sessionButton);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/ }));
    await waitFor(() => {
      expect(refreshSessions).toHaveBeenCalled();
    });
  });
});

describe('GlobalHeader recent models', () => {
  function modelSpores(): { switchToModel: ReturnType<typeof vi.fn> } {
    const switchToModel = vi.fn(async () => undefined);
    useAppStore.setState({ switchToModel });
    return { switchToModel };
  }

  async function openSwitchDialog(): Promise<void> {
    fireEvent.click(screen.getByText('test-model', { selector: '.header-model' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch model\u2026' }));
    await screen.findByRole('dialog', { name: 'Switch model' });
  }

  it('switches directly from a recent model chip', async () => {
    const { switchToModel } = modelSpores();
    window.localStorage.setItem(
      'helion.models.recent.v1',
      JSON.stringify(['qwen2.5-coder:7b', 'claude-sonnet-4-5']),
    );
    renderHeader();
    await openSwitchDialog();

    fireEvent.click(screen.getByRole('button', { name: 'qwen2.5-coder:7b' }));
    await waitFor(() => {
      expect(switchToModel).toHaveBeenCalledWith('qwen2.5-coder:7b');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Switch model' })).toBeNull();
    });
  });

  it('records a typed model id as recent and shows it next time', async () => {
    const { switchToModel } = modelSpores();
    renderHeader();
    await openSwitchDialog();

    const input = screen.getByLabelText('Model id');
    fireEvent.change(input, { target: { value: 'gpt-5-turbo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(switchToModel).toHaveBeenCalledWith('gpt-5-turbo');
    });

    await openSwitchDialog();
    expect(screen.getByRole('button', { name: 'gpt-5-turbo' })).toBeDefined();
  });

  it('hides the recent section when nothing has been recorded', async () => {
    modelSpores();
    renderHeader();
    await openSwitchDialog();
    expect(screen.queryByText('Recent')).toBeNull();
    expect(screen.getByLabelText('Model id')).toBeDefined();
  });
});
