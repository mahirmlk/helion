// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listDirMock = vi.fn();

vi.mock('../src/state/ipc.js', () => ({
  listDir: (...args: unknown[]) => listDirMock(...args),
}));

import { FileTree, isIgnoredPath } from '../src/components/files/FileTree.js';

describe('FileTree', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    listDirMock.mockReset();
    listDirMock.mockImplementation(async (_root: string, path?: string) =>
      path
        ? [{ name: 'main.ts', path: `${path}/main.ts`, kind: 'File' }]
        : [
            { name: 'src', path: 'src', kind: 'Directory' },
            { name: 'keep.ts', path: 'keep.ts', kind: 'File' },
          ],
    );
  });

  it('expands directories without selecting them as files', async () => {
    const onSelect = vi.fn();
    render(<FileTree root="/workspace" onSelect={onSelect} />);

    await waitFor(() => expect(screen.getByRole('button', { name: /src/ })).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: /src/ }));

    await waitFor(() => expect(screen.getByRole('button', { name: /main\.ts/ })).toBeDefined());
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /main\.ts/ }));
    expect(onSelect).toHaveBeenCalledWith('src/main.ts');
  });

  it('hides ignored paths from the tree without hiding other entries', async () => {
    render(<FileTree root="/workspace" ignoredPaths={['src']} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /keep\.ts/ })).toBeDefined());
    expect(screen.queryByRole('button', { name: /^src/ })).toBeNull();
  });

  it('matches ignored entries exactly and by prefix, separator-normalized', () => {
    expect(isIgnoredPath('dist', ['dist'])).toBe(true);
    expect(isIgnoredPath('dist/out.js', ['dist'])).toBe(true);
    expect(isIgnoredPath('src/dist', ['dist'])).toBe(false);
    expect(isIgnoredPath('dist2', ['dist'])).toBe(false);
    expect(isIgnoredPath('a\\b', ['a/b'])).toBe(true);
    expect(isIgnoredPath('anything', [''])).toBe(false);
  });
});
