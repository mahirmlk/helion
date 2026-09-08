import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HomeView } from './HomeView.js';
import { useAppStore } from '../../state/store.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    cwd: '',
    sessions: [],
    sessionOverrides: {},
    changedFiles: [],
  });
});

describe('HomeView', () => {
  it('renders the no-project empty state with an actionable next step', () => {
    render(<HomeView />);
    expect(screen.getByText('No workspace yet')).toBeDefined();
    expect(
      screen.getByText('Open a project to give Helion a place to work.'),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
  });

  it('renders the composer as the primary focus when a project is open', () => {
    useAppStore.setState({ cwd: '/proj' });
    render(<HomeView />);
    expect(screen.getByText('What are we building?')).toBeDefined();
    expect(screen.getByLabelText('Message Helion')).toBeDefined();
    expect(screen.getByRole('button', { name: 'New session on proj' })).toBeDefined();
  });

  it('renders the no-session empty state when there is no recent work', () => {
    useAppStore.setState({ cwd: '/proj', sessions: [] });
    render(<HomeView />);
    expect(screen.getByText('Ready when you are.')).toBeDefined();
    expect(
      screen.getByText('Start a new session or continue recent work.'),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'New session' })).toBeDefined();
  });

  it('lists recent work when sessions exist', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
    });
    render(<HomeView />);
    expect(screen.getByText('Recent work')).toBeDefined();
    expect(screen.getByText('Fix streaming bug')).toBeDefined();
  });

  it('offers Continue session for the most recent session and navigates to it', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
      route: { name: 'home' },
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue session' }));
    expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's1' });
  });

  it('opens the clicked recent session', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
      route: { name: 'home' },
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: /Fix streaming bug/ }));
    expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's1' });
  });
});
