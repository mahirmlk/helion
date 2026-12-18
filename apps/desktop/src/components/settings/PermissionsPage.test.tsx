import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const revokeProjectPermissionsMock = vi.hoisted(() => vi.fn());

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/ipc.js')>();
  return { ...actual, revokeProjectPermissions: revokeProjectPermissionsMock };
});

import { useAppStore } from '../../state/store.js';
import { PermissionsPage } from './PermissionsPage.js';

beforeEach(() => {
  window.localStorage.clear();
  revokeProjectPermissionsMock.mockReset();
  useAppStore.setState({ prefs: {}, sessionAllowedActions: [], cwd: '/project', running: false });
});

afterEach(() => cleanup());

describe('PermissionsPage', () => {
  it('presents no category level switches (rules decide, not settings)', () => {
    render(<PermissionsPage />);
    expect(screen.queryByRole('radiogroup', { name: 'Files permission level' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear saved category preferences' })).toBeNull();
    expect(screen.getAllByText(/permissions\.json/).length).toBeGreaterThan(0);
  });

  it('lists recent action approvals from this chat session', () => {
    useAppStore.setState({
      sessionAllowedActions: [
        { key: 'shell:git-status', tool: 'shell', detail: 'run git status in C:/repo' },
      ],
    });
    render(<PermissionsPage />);
    expect(
      screen.getByText((_content, element) =>
        element !== null && element.tagName === 'LI'
          ? element.textContent === 'Allowed for this chat: shell - run git status in C:/repo'
          : false,
      ),
    ).toBeDefined();
  });

  it('confirms before revoking persistent approvals for the current project', async () => {
    revokeProjectPermissionsMock.mockResolvedValue('Revoked persistent permissions for /project.');
    render(<PermissionsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Forget project approvals' }));
    expect(screen.getByRole('dialog', { name: 'Forget project approvals' })).toBeDefined();
    expect(revokeProjectPermissionsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Forget approvals' }));

    await waitFor(() => {
      expect(revokeProjectPermissionsMock).toHaveBeenCalledWith('/project');
      expect(screen.getByRole('status').textContent).toContain('Revoked persistent permissions');
    });
  });

  it('disables project revocation while an agent run is active', () => {
    useAppStore.setState({ running: true });
    render(<PermissionsPage />);

    expect(screen.getByRole('button', { name: 'Forget project approvals' })).toHaveProperty(
      'disabled',
      true,
    );
  });
});
