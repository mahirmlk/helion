import { describe, expect, it } from 'vitest';
import { renderTranscript } from '../src/lib/transcript.js';
import type { DisplayMessage } from '../src/state/store.js';

const base = { sessionId: 'sess_test', model: 'test-model' };

describe('renderTranscript', () => {
  it('renders a header with session metadata', () => {
    const text = renderTranscript([], base);
    expect(text).toContain('# Helion transcript');
    expect(text).toContain('sess_test');
    expect(text).toContain('test-model');
  });

  it('renders user and assistant messages as sections', () => {
    const messages: DisplayMessage[] = [
      { kind: 'user', id: '1', text: 'hello agent', at: 0 },
      { kind: 'assistant-complete', id: '2', text: 'hi human', toolCalls: [], at: 0 },
    ];
    const text = renderTranscript(messages, base);
    expect(text).toContain('## you');
    expect(text).toContain('hello agent');
    expect(text).toContain('## helion');
    expect(text).toContain('hi human');
  });

  it('fences tool output and marks errors', () => {
    const messages: DisplayMessage[] = [
      {
        kind: 'tool-call',
        id: '3',
        name: 'bash',
        args: '',
        status: 'done',
        output: 'ok',
        at: 0,
        durationMs: 12,
      },
      {
        kind: 'tool-call',
        id: '4',
        name: 'edit',
        args: '',
        status: 'error',
        output: 'boom',
        at: 0,
      },
    ];
    const text = renderTranscript(messages, base);
    expect(text).toContain('```');
    expect(text).toContain('ok');
    expect(text).toContain('✗ edit');
    expect(text).toContain('boom');
  });

  it('does not break the fence when output contains backticks', () => {
    const messages: DisplayMessage[] = [
      {
        kind: 'tool-call',
        id: '5',
        name: 'read',
        args: '',
        status: 'done',
        output: '```\ncode\n```',
        at: 0,
      },
    ];
    const text = renderTranscript(messages, base);
    expect(text).toContain('````');
  });

  it('renders plan steps as checkboxes', () => {
    const messages: DisplayMessage[] = [
      {
        kind: 'plan',
        id: '6',
        text: 'the plan',
        at: 0,
        steps: [
          { id: 's1', tool: 'read', args: {}, rationale: 'first', status: 'done' },
          { id: 's2', tool: 'edit', args: {}, rationale: 'second' },
        ],
      },
    ];
    const text = renderTranscript(messages, base);
    expect(text).toContain('- [x] read — first');
    expect(text).toContain('- [ ] edit — second');
  });

  it('renders info, error, compaction, and thinking blocks', () => {
    const messages: DisplayMessage[] = [
      { kind: 'info', id: '7', text: 'fyi', at: 0 },
      { kind: 'error', id: '8', message: 'bad', at: 0 },
      { kind: 'compaction', id: '9', beforeTokens: 100, afterTokens: 20, summary: 's', at: 0 },
      { kind: 'thinking', id: '10', text: 'hmm', at: 0 },
    ];
    const text = renderTranscript(messages, base);
    expect(text).toContain('> fyi');
    expect(text).toContain('error: bad');
    expect(text).toContain('100 → 20 tokens');
    expect(text).toContain('💭 hmm');
  });
});
