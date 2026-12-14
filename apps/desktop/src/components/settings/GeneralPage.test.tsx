import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GeneralPage } from './GeneralPage.js';

afterEach(() => cleanup());

describe('GeneralPage honest-disabled controls', () => {
  it('disables controls whose saved preferences are not applied by the runtime', () => {
    render(<GeneralPage />);
    const startup = screen.getByRole('combobox', { name: 'Startup behavior' }) as HTMLSelectElement;
    expect(startup.disabled).toBe(true);
    const language = screen.getByRole('combobox', { name: 'Language' }) as HTMLSelectElement;
    expect(language.disabled).toBe(true);
    const uiScale = screen.getByRole('combobox', { name: 'UI scale' }) as HTMLSelectElement;
    expect(uiScale.disabled).toBe(true);
    expect(
      screen.getAllByRole('switch').every((control) => (control as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(screen.getByText('Auto-save is not connected yet.')).toBeTruthy();
  });
});
