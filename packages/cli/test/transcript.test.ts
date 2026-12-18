import { describe, expect, it } from 'vitest';
import { extractCopyText, parseCopyTarget, renderTranscript } from '../src/lib/transcript.js';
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

  it('redacts credential-shaped values and sensitive file output in exports', () => {
    const messages: DisplayMessage[] = [
      { kind: 'user', id: '11', text: 'use sk-abcdefghijklmnopqrstuvwxyz123456', at: 0 },
      {
        kind: 'tool-call',
        id: '12',
        name: 'read',
        args: { path: '.env' },
        status: 'done',
        output: 'API_KEY=do-not-export',
        at: 0,
      },
      {
        kind: 'tool-call',
        id: '13',
        name: 'bash',
        args: {},
        status: 'done',
        output: 'token sk-abcdefghijklmnopqrstuvwxyz123456',
        at: 0,
      },
    ];

    const text = renderTranscript(messages, base);
    expect(text).toContain('[redacted:openai-style-api-key]');
    expect(text).toContain('[redacted:sensitive file output]');
    expect(text).not.toContain('do-not-export');
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(extractCopyText(messages, 'tool', { sessionId: 's', model: 'm' })).toContain(
      '[redacted:openai-style-api-key]',
    );
  });
});

describe('parseCopyTarget', () => {
  it('maps aliases and falls back to last', () => {
    expect(parseCopyTarget('')).toBe('last');
    expect(parseCopyTarget('tool')).toBe('tool');
    expect(parseCopyTarget('output')).toBe('tool');
    expect(parseCopyTarget('user')).toBe('user');
    expect(parseCopyTarget('prompt')).toBe('user');
    expect(parseCopyTarget('all')).toBe('all');
    expect(parseCopyTarget('transcript')).toBe('all');
    expect(parseCopyTarget('nonsense')).toBe('last');
  });
});

describe('extractCopyText', () => {
  const opts = { sessionId: 's', model: 'm' };
  const messages: DisplayMessage[] = [
    { kind: 'user', id: '1', text: 'my question', at: 0 },
    {
      kind: 'tool-call',
      id: '2',
      name: 'bash',
      args: '',
      status: 'done',
      output: 'tool output',
      at: 0,
    },
    { kind: 'assistant-complete', id: '3', text: 'final answer', toolCalls: [], at: 0 },
  ];

  it('extracts the last assistant response', () => {
    expect(extractCopyText(messages, 'last', opts)).toBe('final answer');
  });

  it('extracts the newest non-empty tool output', () => {
    const withEmptyTool: DisplayMessage[] = [
      ...messages,
      { kind: 'tool-call', id: '4', name: 'grep', args: '', status: 'done', output: '', at: 0 },
    ];
    expect(extractCopyText(withEmptyTool, 'tool', opts)).toBe('tool output');
  });

  it('extracts the last user prompt', () => {
    expect(extractCopyText(messages, 'user', opts)).toBe('my question');
  });

  it('renders the whole transcript for all', () => {
    const text = extractCopyText(messages, 'all', opts);
    expect(text).toContain('# Helion transcript');
    expect(text).toContain('final answer');
  });

  it('returns null when there is nothing to copy', () => {
    expect(extractCopyText([], 'last', opts)).toBeNull();
    expect(extractCopyText([], 'tool', opts)).toBeNull();
    expect(extractCopyText([], 'user', opts)).toBeNull();
  });
});
