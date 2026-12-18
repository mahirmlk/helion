import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GeneralPage } from './GeneralPage.js';

afterEach(() => cleanup());

describe('GeneralPage honest summaries', () => {
  it('presents no inert startup/editing controls', () => {
    render(<GeneralPage />);
    expect(screen.queryByRole('combobox', { name: 'Startup behavior' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Language' })).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText(/No session starts automatically/)).toBeTruthy();
  });
});
