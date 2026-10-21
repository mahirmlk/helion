import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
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

const readFileMock = readFile as unknown as Mock;
const subscribeMock = subscribeToFileChanges as unknown as Mock;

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
  it('drops stale watcher reads so older responses never overwrite newer content', async () => {
    const initial = deferred<ReadResult>();
    const firstWatch = deferred<ReadResult>();
    const secondWatch = deferred<ReadResult>();
    const reads = [initial.promise, firstWatch.promise, secondWatch.promise];
    let call = 0;
    readFileMock.mockImplementation(() => {
      const value = reads[call];
      call += 1;
      return value;
    });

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
