import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ModelPicker } from '../src/components/model-picker.jsx';
import { TranscriptSearch, messageSearchText } from '../src/components/transcript-search.jsx';
import type { DisplayMessage } from '../src/state/store.js';

async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

async function press(stdin: { write(s: string): void }, key: string): Promise<void> {
  stdin.write(key);
  await new Promise((r) => setTimeout(r, 30));
}

async function typeText(stdin: { write(s: string): void }, text: string): Promise<void> {
  for (const ch of text) await press(stdin, ch);
}

const MESSAGES: DisplayMessage[] = [
  { kind: 'user', id: 'm1', text: 'fix the needle bug', at: 1 },
  { kind: 'assistant-complete', id: 'm2', text: 'nothing here', toolCalls: [], at: 2 },
  {
    kind: 'tool-call',
    id: 'm3',
    name: 'grep',
    args: {},
    at: 3,
    status: 'done',
    output: 'needle found',
  },
];

describe('TranscriptSearch (Ctrl+F)', () => {
  it('extracts searchable text per message kind', () => {
    expect(messageSearchText(MESSAGES[2]!)).toContain('needle found');
    expect(messageSearchText({ kind: 'error', id: 'e', message: 'boom', at: 0 })).toBe('boom');
  });

  it('finds transcript matches and Enter selects deterministically', async () => {
    const onSelect = vi.fn();
    const view = render(
      React.createElement(TranscriptSearch, {
        messages: MESSAGES,
        onDismiss: () => undefined,
        onSelect,
      }),
    );
    await settle();
    await typeText(view.stdin, 'needle');
    expect(view.lastFrame()).toContain('Match 1 of 2');
    await press(view.stdin, '\r');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ index: 0, total: 2 }));
    view.unmount();
  });
});

describe('ModelPicker (Ctrl+O)', () => {
  it('Enter switches to the navigated (provider, model) entry', async () => {
    const onSelect = vi.fn();
    const view = render(
      React.createElement(ModelPicker, {
        entries: [
          { model: 'shared', providerId: 'provider-a' },
          { model: 'shared', providerId: 'provider-b' },
        ],
        current: { model: 'shared', providerId: 'provider-a' },
        onSelect,
        onDismiss: () => undefined,
      }),
    );
    await settle();
    expect(view.lastFrame()).toContain('* shared (provider-a)');
    await press(view.stdin, '\u001b[B');
    await press(view.stdin, '\r');
    expect(onSelect).toHaveBeenCalledWith({ model: 'shared', providerId: 'provider-b' });
    view.unmount();
  });
});
