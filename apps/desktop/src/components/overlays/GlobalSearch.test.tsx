import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEntry } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage, OpenFile } from '../../state/types.js';
import { GlobalSearch } from './GlobalSearch.js';

function session(id: string, title: string): SessionEntry {
  return { id, title, model: 'm', createdAt: 0, updatedAt: 0 };
}

function message(id: string, role: ChatMessage['role'], text: string): ChatMessage {
  return { id, role, text, createdAt: 0 };
}

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    activeOverlay: null,
    id: 's1',
    cwd: '/proj',
    sessions: [session('s1', 'Fix the auth bug'), session('s2', 'Write the docs')],
    sessionOverrides: {},
    messages: [
      message('m1', 'user', 'please fix the login flow'),
      message('m2', 'assistant', 'I updated the auth middleware'),
      message('m3', 'user', 'now write the docs'),
    ],
    tabs: [],
    openFile: {
      path: '/proj/src/auth.ts',
      content: '',
      dirty: false,
      loadedAt: 0,
    } satisfies OpenFile,
    artifacts: [],
    navigate: vi.fn(),
    openTab: vi.fn(),
  });
});

describe('GlobalSearch', () => {
  it('prompts for a query when open with empty input', () => {
    render(<GlobalSearch open />);
    expect(screen.getByText('Type to search')).toBeDefined();
  });

  it('groups results under Sessions, Files and Messages', () => {
    render(<GlobalSearch open />);
    fireEvent.change(screen.getByLabelText('Search everything'), {
      target: { value: 'auth' },
    });
    expect(screen.getAllByText('Sessions').length).toBeGreaterThan(0);
    expect(screen.getByText('Fix the auth bug')).toBeDefined();
    expect(screen.getAllByText('Files').length).toBeGreaterThan(0);
    expect(screen.getByText('/proj/src/auth.ts')).toBeDefined();
    expect(screen.getAllByText('Messages').length).toBeGreaterThan(0);
  });

  it('navigates to a session result on click', () => {
    render(<GlobalSearch open />);
    fireEvent.change(screen.getByLabelText('Search everything'), {
      target: { value: 'docs' },
    });
    fireEvent.click(screen.getByText('Write the docs'));
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({
      name: 'chat',
      sessionId: 's2',
    });
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('opens the file tab for a file result', () => {
    render(<GlobalSearch open />);
    fireEvent.change(screen.getByLabelText('Search everything'), {
      target: { value: 'auth.ts' },
    });
    fireEvent.click(screen.getByText('/proj/src/auth.ts'));
    expect(useAppStore.getState().openTab).toHaveBeenCalledWith('/proj/src/auth.ts');
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'files' });
  });

  it('shows no results state for unknown queries', () => {
    render(<GlobalSearch open />);
    fireEvent.change(screen.getByLabelText('Search everything'), {
      target: { value: 'zzzznotfound' },
    });
    expect(screen.getByText('No results')).toBeDefined();
  });

  it('closes on Escape', () => {
    render(<GlobalSearch open />);
    fireEvent.keyDown(screen.getByLabelText('Search everything'), { key: 'Escape' });
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('renders nothing when closed', () => {
    render(<GlobalSearch open={false} />);
    expect(screen.queryByRole('dialog', { name: 'Global search' })).toBeNull();
  });
});
