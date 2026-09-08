// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const listDirMock = vi.fn();

vi.mock('../src/state/ipc.js', () => ({
  listDir: (...args: unknown[]) => listDirMock(...args),
}));

import { FileTree } from '../src/components/files/FileTree.js';

describe('FileTree', () => {
  beforeEach(() => {
    listDirMock.mockReset();
    listDirMock.mockImplementation(async (_root: string, path?: string) =>
      path
        ? [{ name: 'main.ts', path: `${path}/main.ts`, kind: 'File' }]
        : [{ name: 'src', path: 'src', kind: 'Directory' }],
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
});
