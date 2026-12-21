// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

import { useAppStore } from '../../state/store.js';
import { FilesView } from './FilesView.js';

afterEach(() => cleanup());

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  listenMock.mockResolvedValue(() => undefined);
  invokeMock.mockImplementation(async (cmd: string, args?: { relative?: string | null }) => {
    if (cmd === 'list_dir') {
      const relative = args?.relative ?? null;
      if (relative === null) {
        return [
          { name: 'src', path: 'src', kind: 'Directory', size: 0, modifiedMs: 1 },
          { name: 'main.ts', path: 'main.ts', kind: 'File', size: 10, modifiedMs: 2 },
          { name: 'notes.md', path: 'notes.md', kind: 'File', size: 5, modifiedMs: 3 },
        ];
      }
      if (relative === 'src') {
        return [
          { name: 'main.ts', path: 'src/main.ts', kind: 'File', size: 10, modifiedMs: 4 },
          { name: 'session.ts', path: 'src/session.ts', kind: 'File', size: 8, modifiedMs: 5 },
        ];
      }
      return [];
    }
    return undefined;
  });
  useAppStore.setState({
    cwd: '/proj',
    sort: 'name',
    changedFiles: [],
    openFile: null,
    tabs: [],
    activeTabId: null,
    treeRefreshToken: 0,
  });
  window.localStorage.clear();
});

describe('FilesView', () => {
  it('renders the workspace empty state when no project is open', () => {
    useAppStore.setState({ cwd: '' });
    render(<FilesView />);
    expect(screen.getByText('No workspace yet')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Browse projects' }));
    expect(useAppStore.getState().route).toEqual({ name: 'projects' });
  });

  it('renders the tree with directories and files', async () => {
    render(<FilesView />);
    await waitFor(() => expect(screen.getByRole('button', { name: /src/ })).toBeDefined());
    expect(screen.getByRole('button', { name: /main\.ts/ })).toBeDefined();
  });

  it('search filters files across directories', async () => {
    render(<FilesView />);
    fireEvent.change(screen.getByLabelText('Search files'), {
      target: { value: 'main' },
    });
    await waitFor(() => expect(screen.getByTestId('files-search-results')).toBeDefined());
    const rows = screen.getAllByTestId('files-result-path').map((el) => el.textContent);
    expect(rows).toContain('src/main.ts');
    expect(rows).toContain('main.ts');
    expect(rows).not.toContain('notes.md');
  });

  it('shows a no-match message when the search finds nothing', async () => {
    render(<FilesView />);
    fireEvent.change(screen.getByLabelText('Search files'), {
      target: { value: 'nope' },
    });
    await waitFor(() => expect(screen.getByText(/No files match/)).toBeDefined());
  });

  it('opening a search result opens a tab and routes to files', async () => {
    render(<FilesView />);
    fireEvent.change(screen.getByLabelText('Search files'), {
      target: { value: 'session' },
    });
    const result = await screen.findByText('src/session.ts');
    fireEvent.click(result);
    const state = useAppStore.getState();
    expect(state.route).toEqual({ name: 'files' });
    expect(state.tabs.map((t) => t.path)).toEqual(['src/session.ts']);
  });

  it('collapse all resets expanded folders', async () => {
    render(<FilesView />);
    const src = await screen.findByRole('button', { name: /src/ });
    fireEvent.click(src);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /src\/main\.ts|session\.ts/ })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all folders' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /session\.ts/ })).toBeNull();
    });
  });

  it('switching sort updates the files slice', () => {
    render(<FilesView />);
    fireEvent.change(screen.getByLabelText('Sort files'), {
      target: { value: 'modified' },
    });
    expect(useAppStore.getState().sort).toBe('modified');
  });
});
