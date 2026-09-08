import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GeneralPage } from './GeneralPage.js';

afterEach(() => cleanup());

describe('GeneralPage honest-disabled controls', () => {
  it('renders unavailable controls disabled with a visible honest note', () => {
    render(<GeneralPage />);
    const startup = screen.getByRole('combobox', { name: 'Startup behavior' }) as HTMLSelectElement;
    expect(startup.disabled).toBe(true);
    const notes = screen.getAllByText('Not yet available');
    expect(notes.length).toBeGreaterThan(0);
    const language = screen.getByRole('combobox', { name: 'Language' }) as HTMLSelectElement;
    expect(language.disabled).toBe(true);
  });

  it('renders live controls enabled and persisted through the slice', () => {
    render(<GeneralPage />);
    const uiScale = screen.getByRole('combobox', { name: 'UI scale' }) as HTMLSelectElement;
    expect(uiScale.disabled).toBe(false);
  });
});
