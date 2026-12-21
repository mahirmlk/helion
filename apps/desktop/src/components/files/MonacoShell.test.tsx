import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile, subscribeToFileChanges } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { MonacoShell } from './MonacoShell.js';
import { fullPath } from './format.js';

vi.mock('../../state/ipc.js', () => ({
  readFile: vi.fn(),
  subscribeToFileChanges: vi.fn(),
}));

vi.mock('../MonacoEditor.js', () => ({
  MonacoEditor: () => null,
  languageForPath: () => 'plaintext',
}));

const readFileMock = vi.mocked(readFile);
const subscribeMock = vi.mocked(subscribeToFileChanges);

type WatchHandler = (ev: { path: string; kind: string }) => void;
type ReadResult = { path: string; size: number; modifiedMs: number; text: string };

let mountedWatcher: WatchHandler = () => {};

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function cacheKey(cwd: string, rel: string): string {
  return fullPath(cwd, rel).replace(/\\/g, '/').toLowerCase();
}

const CWD = 'C:/proj';
const TAB = { id: 'src/a.ts', path: 'src/a.ts', pinned: false };

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  subscribeMock.mockImplementation((h: WatchHandler) => {
    mountedWatcher = h;
    return Promise.resolve(() => {});
  });
  useAppStore.setState({
    cwd: CWD,
    tabs: [TAB],
    activeTabId: TAB.id,
    contentByPath: {},
    diffMode: false,
    splitActive: false,
    diffTotals: null,
    openFile: null,
  });
});

describe('MonacoShell', () => {
  it('keeps the selected tab when returning with a stale context file', async () => {
    useAppStore.setState({
      openFile: { path: 'closed.ts', content: '', dirty: false, loadedAt: 1 },
    });
    readFileMock.mockResolvedValue({ path: TAB.path, size: 1, modifiedMs: 1, text: 'body' });
    render(<MonacoShell />);
    await act(async () => {});
    expect(useAppStore.getState().tabs).toEqual([TAB]);
    expect(useAppStore.getState().activeTabId).toBe(TAB.id);
  });

  it('shows read errors only on the affected tab and ends the loading state', async () => {
    readFileMock.mockResolvedValueOnce({ path: TAB.path, size: 1, modifiedMs: 1, text: 'body' });
    readFileMock.mockRejectedValueOnce(new Error('No file'));
    render(<MonacoShell />);
    await act(async () => {});
    await act(async () => {
      useAppStore.getState().openTab('missing.ts');
    });
    expect(await screen.findByText('No file')).toBeDefined();
    expect(screen.queryByTestId('editor-loading')).toBeNull();
    fireEvent.click(screen.getByTestId('editor-tab-0'));
    expect(screen.queryByText('No file')).toBeNull();
  });

  it('drops stale watcher reads so older responses never overwrite newer content', async () => {
    const initial = deferred<ReadResult>();
    const firstWatch = deferred<ReadResult>();
    const secondWatch = deferred<ReadResult>();
    readFileMock
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(firstWatch.promise)
      .mockReturnValueOnce(secondWatch.promise);

    render(<MonacoShell />);

    await act(async () => {
      initial.resolve({ path: 'src/a.ts', size: 1, modifiedMs: 1, text: 'old' });
    });
    expect(useAppStore.getState().contentByPath[cacheKey(CWD, 'src/a.ts')]?.current).toBe('old');

    await act(async () => {
      mountedWatcher({ path: `${CWD}/src/a.ts`, kind: 'update' });
    });
    await act(async () => {
      mountedWatcher({ path: `${CWD}/src/a.ts`, kind: 'update' });
    });

    await act(async () => {
      secondWatch.resolve({ path: 'src/a.ts', size: 1, modifiedMs: 3, text: 'new' });
    });
    await act(async () => {
      firstWatch.resolve({ path: 'src/a.ts', size: 1, modifiedMs: 2, text: 'stale' });
    });

    expect(useAppStore.getState().contentByPath[cacheKey(CWD, 'src/a.ts')]?.current).toBe('new');
  });

  it('keys the content cache by absolute path', async () => {
    readFileMock.mockResolvedValue({ path: 'src/a.ts', size: 1, modifiedMs: 1, text: 'body' });
    render(<MonacoShell />);
    await act(async () => {});
    expect(useAppStore.getState().contentByPath[cacheKey(CWD, 'src/a.ts')]).toBeDefined();
    expect(useAppStore.getState().contentByPath['src/a.ts']).toBeUndefined();
  });

  it('re-reads the active file on remount even when the cache is populated', async () => {
    readFileMock.mockResolvedValue({ path: 'src/a.ts', size: 1, modifiedMs: 1, text: 'body' });
    const first = render(<MonacoShell />);
    await act(async () => {});
    expect(readFileMock).toHaveBeenCalledTimes(1);
    first.unmount();
    render(<MonacoShell />);
    await act(async () => {});
    expect(readFileMock).toHaveBeenCalledTimes(2);
  });
});
