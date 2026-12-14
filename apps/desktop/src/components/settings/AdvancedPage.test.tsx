import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AdvancedPage } from './AdvancedPage.js';

afterEach(() => cleanup());

describe('AdvancedPage honest-disabled controls', () => {
  it('does not present unwired logging and diagnostics controls as active', () => {
    render(<AdvancedPage />);

    expect(
      (screen.getByRole('combobox', { name: 'Log level' }) as HTMLSelectElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText('Logging controls are not connected yet.')).toBeTruthy();
    expect(screen.getByText('Developer diagnostics are not available yet.')).toBeTruthy();
    expect(screen.getByText('Diagnostic export is not available yet.')).toBeTruthy();
  });
});
