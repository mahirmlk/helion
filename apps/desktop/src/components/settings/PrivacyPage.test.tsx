import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { PrivacyPage } from './PrivacyPage.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({ cwd: '/proj', history: ['secret prompt'] });
  useAppStore.getState().pushHistory('secret prompt');
});

describe('PrivacyPage', () => {
  it('states telemetry is absent without a fake toggle', () => {
    render(<PrivacyPage />);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByText(/describes|Neither is implemented|not implemented/i)).toBeTruthy();
  });

  it('explains provider data flow without absolute local-only claims', () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/sent to the provider endpoint you configured/)).toBeTruthy();
    expect(screen.queryByText(/does not upload your workspace anywhere/)).toBeNull();
  });

  it('clears this project\u2019s prompt recall on demand', () => {
    render(<PrivacyPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(useAppStore.getState().history).toEqual([]);
    expect(screen.getByText(/Cleared for this project/)).toBeTruthy();
  });
});
