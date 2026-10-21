// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';
import { Dialog } from './Dialog.js';

afterEach(() => {
  cleanup();
});

function HookedDialog(props: { onConfirm?: () => void }): React.ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        reopen
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        {...(props.onConfirm !== undefined ? { onConfirm: props.onConfirm } : {})}
        title="Delete session"
      >
        <p>This action requires confirmation.</p>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('renders with role dialog and an accessible title', () => {
    render(
      <Dialog open onClose={() => {}} title="Delete session">
        <p>body</p>
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Delete session' })).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Delete session' }).getAttribute('aria-modal')).toBe(
      'true',
    );
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Delete session">
        <p>body</p>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('confirms on Enter when onConfirm is provided', () => {
    const onConfirm = vi.fn();
    render(
      <Dialog open onClose={() => {}} onConfirm={onConfirm} title="Delete session">
        <p>body</p>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does not hijack Enter pressed on a button', () => {
    const onConfirm = vi.fn();
    render(
      <Dialog open onClose={() => {}} onConfirm={onConfirm} title="Delete session">
        <Button>Cancel</Button>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Enter' });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('traps Tab focus inside the dialog', () => {
    render(
      <Dialog open onClose={() => {}} title="Delete session">
        <Button>First</Button>
        <Button>Last</Button>
      </Dialog>,
    );
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes via Escape and restores focus to the previously focused element', () => {
    render(<HookedDialog />);
    const reopen = screen.getByRole('button', { name: 'reopen' });
    reopen.focus();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Delete session' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Delete session' })).toBeNull();
    expect(document.activeElement).toBe(reopen);
    const cancel = screen.queryByRole('button', { name: 'Cancel' });
    expect(cancel).toBeNull();
  });
});
