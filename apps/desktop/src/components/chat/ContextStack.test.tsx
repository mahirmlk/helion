import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { ToastHost, ToastProvider } from '../../ui/index.js';
import { ContextStack } from './ContextStack.js';

const getGitBranchMock = vi.fn(async (_cwd: string): Promise<string | null> => null);

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../state/ipc.js')>();
  return { ...original, getGitBranch: (cwd: string) => getGitBranchMock(cwd) };
});

type ClipboardStub = { writeText: ReturnType<typeof vi.fn> };

function setClipboard(clipboard: ClipboardStub | undefined): void {
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: clipboard,
  });
}

afterEach(() => {
  cleanup();
  setClipboard(undefined);
  vi.useRealTimers();
});

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    cwd: '/proj',
    id: 's1',
    messages: [],
    sessions: [],
    sessionOverrides: {},
    projects: [],
    openFile: null,
    contextChips: ['notes.md'],
    setOpenFile: vi.fn(),
    removeContextChip: vi.fn(),
  });
});

function renderStack(): void {
  render(
    <ToastProvider>
      <ContextStack />
      <ToastHost />
    </ToastProvider>,
  );
}

describe('ContextStack copy', () => {
  it('shows a success toast only after the clipboard write resolves', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    setClipboard({ writeText });
    renderStack();

    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }));
    expect(writeText).toHaveBeenCalledWith('notes.md');

    await act(async () => {});
    expect(screen.getByText('Copied')).toBeDefined();
    expect(document.querySelector('.hl-toast-success')).not.toBeNull();
  });

  it('shows an error toast instead of success when the clipboard write fails', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValue(new Error('denied'));
    setClipboard({ writeText });
    renderStack();

    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }));

    await act(async () => {});
    expect(screen.getByText('Copy failed')).toBeDefined();
    expect(document.querySelector('.hl-toast-error')).not.toBeNull();
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it('shows an error toast when the clipboard API is unavailable', async () => {
    setClipboard(undefined);
    renderStack();

    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }));

    await act(async () => {});
    expect(screen.getByText('Copy failed')).toBeDefined();
    expect(screen.queryByText('Copied')).toBeNull();
  });
});

describe('ContextStack repository row', () => {
  beforeEach(() => {
    getGitBranchMock.mockResolvedValue(null);
  });

  it('shows the branch from the typed Git snapshot when present', async () => {
    getGitBranchMock.mockResolvedValue('feat/branch-chip');
    renderStack();
    expect(await screen.findByText('feat/branch-chip')).toBeDefined();
    expect(getGitBranchMock).toHaveBeenCalledWith('/proj');
  });

  it('omits the branch chip outside a repository', async () => {
    getGitBranchMock.mockResolvedValue(null);
    renderStack();
    expect(screen.getByRole('button', { name: 'proj' })).toBeDefined();
    await act(async () => {});
    expect(screen.queryByText('feat/branch-chip')).toBeNull();
  });

  it('shows the folder basename when the project is not in recents', () => {
    renderStack();
    expect(screen.getByRole('button', { name: 'proj' })).toBeDefined();
  });

  it('shows the confirmed-change count only after writes are confirmed', () => {
    renderStack();
    expect(screen.queryByText(/files? changed/)).toBeNull();

    cleanup();
    useAppStore.setState({
      changeRecords: [
        { path: 'src/a.ts', toolCallId: 'tc-1', toolName: 'write_file' },
        { path: 'src/b.ts', toolCallId: 'tc-2', toolName: 'edit_file' },
      ],
    });
    renderStack();
    expect(screen.getByText('2 files changed')).toBeDefined();
  });

  it('adds ± totals only when every record carries line stats', () => {
    cleanup();
    useAppStore.setState({
      changeRecords: [
        { path: 'src/a.ts', toolCallId: 'tc-1', toolName: 'edit_file', additions: 3, deletions: 1 },
        { path: 'src/b.ts', toolCallId: 'tc-2', toolName: 'edit_file', additions: 2, deletions: 4 },
      ],
    });
    renderStack();
    expect(screen.getByText(/2 files changed/)).toBeDefined();
    expect(screen.getByText(/\+5/)).toBeDefined();

    cleanup();
    useAppStore.setState({
      changeRecords: [
        { path: 'src/a.ts', toolCallId: 'tc-1', toolName: 'edit_file', additions: 3, deletions: 1 },
        { path: 'src/b.ts', toolCallId: 'tc-2', toolName: 'write_file' },
      ],
    });
    renderStack();
    expect(screen.getByText('2 files changed')).toBeDefined();
  });
});
