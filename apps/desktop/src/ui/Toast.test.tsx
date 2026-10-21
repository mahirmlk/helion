// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastHost, ToastProvider, useToasts } from './Toast.js';

afterEach(() => {
  act(() => {
    cleanup();
  });
  vi.useRealTimers();
});

function Probe(): React.ReactElement {
  const { toast, dismiss, toasts } = useToasts();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          toast({
            variant: 'success',
            title: 'Session archived',
            description: 'You can restore it later.',
            action: { label: 'Undo', onClick: () => undefined },
          })
        }
      >
        add-success
      </button>
      <button
        type="button"
        onClick={() => toast({ variant: 'error', title: 'Failed', timeout: 0 })}
      >
        add-persistent
      </button>
      <button type="button" onClick={() => dismiss(toasts[0]?.id ?? '')}>
        dismiss-first
      </button>
      <ToastHost />
    </div>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('renders a toast with variant, description and action', () => {
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add-success' }));
    expect(screen.getByText('Session archived')).toBeDefined();
    expect(screen.getByText('You can restore it later.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeDefined();
  });

  it('auto-dismisses after the timeout', () => {
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add-success' }));
    expect(screen.getByText('Session archived')).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Session archived')).toBeNull();
  });

  it('keeps toasts with timeout 0 on screen', () => {
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add-persistent' }));
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(screen.getByText('Failed')).toBeDefined();
  });

  it('dismisses via the dismiss button', () => {
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add-success' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Session archived')).toBeNull();
  });

  it('runs the action and dismisses when the action is clicked', () => {
    const onAction = vi.fn();
    function ActionProbe(): React.ReactElement {
      const { toast } = useToasts();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              toast({
                variant: 'info',
                title: 'Copied',
                action: { label: 'Undo', onClick: onAction },
              })
            }
          >
            add
          </button>
          <ToastHost />
        </div>
      );
    }
    render(
      <ToastProvider>
        <ActionProbe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it('dismisses via the api', () => {
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add-success' }));
    fireEvent.click(screen.getByRole('button', { name: 'dismiss-first' }));
    expect(screen.queryByText('Session archived')).toBeNull();
  });
});

const VARIANTS = ['success', 'info', 'warning', 'error'] as const;

describe('Toast variants', () => {
  it.each(VARIANTS)('renders the %s variant class', (variant) => {
    function VariantProbe(): React.ReactElement {
      const { toast } = useToasts();
      return (
        <div>
          <button
            type="button"
            onClick={() => toast({ variant, title: `Toast ${variant}`, timeout: 0 })}
          >
            add
          </button>
          <ToastHost />
        </div>
      );
    }
    render(
      <ToastProvider>
        <VariantProbe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    const toast = document.querySelector(`.hl-toast-${variant}`);
    expect(toast).not.toBeNull();
    expect(toast?.classList.contains('hl-toast')).toBe(true);
  });

  it('marks the host region as a polite live region', () => {
    function VariantProbe(): React.ReactElement {
      const { toast } = useToasts();
      return (
        <div>
          <button
            type="button"
            onClick={() => toast({ variant: 'info', title: 'Heads up', timeout: 0 })}
          >
            add
          </button>
          <ToastHost />
        </div>
      );
    }
    render(
      <ToastProvider>
        <VariantProbe />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    expect(document.querySelector('.hl-toast-host')?.getAttribute('aria-live')).toBe('polite');
  });
});
