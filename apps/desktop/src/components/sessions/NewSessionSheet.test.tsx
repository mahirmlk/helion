import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { NewSessionSheet } from './NewSessionSheet.js';

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    cwd: '/proj',
    model: 'test-model',
    projects: [
      { path: '/proj', name: 'proj', sessionCount: 2, lastOpenedAt: 2 },
      { path: '/other', name: 'other', sessionCount: 0, lastOpenedAt: 1 },
    ],
    sessions: [],
    sessionOverrides: {},
  });
});

function setSpores(): {
  startSession: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
} {
  const startSession = vi.fn(async () => undefined);
  const navigate = vi.fn();
  useAppStore.setState({ startSession, navigate });
  return { startSession, navigate };
}

describe('NewSessionSheet', () => {
  it('renders project, model and start-with options with editable prompt starters', () => {
    setSpores();
    render(<NewSessionSheet open onClose={() => undefined} />);
    expect(screen.getByText('New session')).toBeDefined();
    expect((screen.getByLabelText('Project') as HTMLSelectElement).value).toBe('/proj');
    expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('test-model');
    expect((screen.getByLabelText('Empty') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Continue from current') as HTMLInputElement).disabled).toBe(
      false,
    );
    expect(screen.getByLabelText('Review project')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText('Fix failing tests')).toHaveProperty('disabled', false);
  });

  it('starts with the chosen model and a review draft for the new session', async () => {
    const { startSession } = setSpores();
    startSession.mockImplementation(async () =>
      useAppStore.setState({ id: 'new', draft: '', error: null }),
    );
    render(<NewSessionSheet open onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'chosen' } });
    fireEvent.click(screen.getByLabelText('Review project'));
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    await vi.waitFor(() => expect(useAppStore.getState().draft).toMatch(/Review this project/));
    expect(startSession).toHaveBeenCalledWith('/proj', 'chosen');
  });

  it('creates a session in the selected project with the current model', async () => {
    const { startSession } = setSpores();
    const onClose = vi.fn();
    render(<NewSessionSheet open onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '/other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    expect(startSession).toHaveBeenCalledWith('/other', 'test-model');
    expect(onClose).toHaveBeenCalled();
  });

  it('continues the most recent session instead of creating one', async () => {
    const { startSession, navigate } = setSpores();
    useAppStore.setState({
      sessions: [
        { id: 'old', title: 'Old', model: 'm', createdAt: 1, updatedAt: 1 },
        { id: 'new', title: 'New', model: 'm', createdAt: 1, updatedAt: 2 },
      ],
    });
    render(<NewSessionSheet open onClose={() => undefined} />);
    fireEvent.click(screen.getByLabelText('Continue from current'));
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    expect(startSession).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ name: 'chat', sessionId: 'new' });
  });

  it('falls back to creating a session when continuing with no sessions', async () => {
    const { startSession, navigate } = setSpores();
    render(<NewSessionSheet open onClose={() => undefined} />);
    fireEvent.click(screen.getByLabelText('Continue from current'));
    expect(
      screen.getByText('No recent session to continue — a new session will be created.'),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    expect(startSession).toHaveBeenCalledWith('/proj', 'test-model');
    expect(navigate).not.toHaveBeenCalled();
  });
});
