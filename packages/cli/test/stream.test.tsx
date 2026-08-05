import { render } from 'ink-testing-library';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { MessageStream } from '../src/components/message-stream.jsx';
import { useCliStore } from '../src/state/store.js';
import type { AgentEvent } from '../src/state/store.js';

function reset() {
  useCliStore.setState({
    sessionId: 's1',
    model: 'm',
    providerId: 'p',
    cwd: '.',
    running: false,
    input: '',
    messages: [],
    history: [],
    stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: 0 },
    pendingPermission: null,
    exitReason: null,
    error: null,
    pendingToolCalls: new Map(),
    permissionQueue: [],
  });
}

function applyEvents(events: AgentEvent[]): void {
  const apply = useCliStore.getState().applyEvent;
  for (const e of events) apply(e);
}

describe('<MessageStream />', () => {
  it('renders empty state without crashing', () => {
    reset();
    const { lastFrame } = render(React.createElement(MessageStream));
    expect(lastFrame()).toBeDefined();
  });

  it('renders a user message', () => {
    reset();
    useCliStore.getState().pushMessage({
      kind: 'user',
      id: 'm1',
      text: 'hello',
      at: Date.now(),
    });
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('hello');
    expect(out).toContain('you');
  });

  it('renders an assistant message in green', () => {
    reset();
    useCliStore.getState().pushMessage({
      kind: 'assistant-complete',
      id: 'a1',
      text: 'hi there',
      toolCalls: [],
      at: Date.now(),
    });
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('hi there');
  });

  it('renders a tool call in progress', () => {
    reset();
    applyEvents([{ type: 'tool_call_start', id: 'tc1', name: 'read' }]);
    applyEvents([
      {
        type: 'tool_call_end',
        id: 'tc1',
        name: 'read',
        arguments: { path: 'x.ts' },
      },
    ]);
    applyEvents([
      {
        type: 'tool_result',
        id: 'tc1',
        name: 'read',
        output: 'file contents',
        is_error: false,
        duration_ms: 12,
      },
    ]);
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('read');
    expect(out).toContain('file contents');
  });

  it('renders an error message in red', () => {
    reset();
    applyEvents([{ type: 'error', error: { message: 'kaboom' } }]);
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('kaboom');
  });

  it('virtualizes: renders only the tail when history overflows the viewport', () => {
    reset();
    const apply = useCliStore.getState().applyEvent;
    for (let i = 0; i < 40; i++) {
      apply({
        type: 'message_start',
        role: 'assistant',
        provider: 'fake',
        model: 'fake/test',
      });
      apply({ type: 'text_delta', delta: `answer ${i}` });
      apply({ type: 'message_end', finish_reason: 'stop' });
    }
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('answer 39');
    expect(out).not.toContain('answer 0');
    expect(out).toContain('earlier messages hidden');
  });

  it('still shows all messages when they fit in the viewport', () => {
    reset();
    useCliStore.getState().pushMessage({
      kind: 'user',
      id: 'only',
      text: 'short',
      at: Date.now(),
    });
    const { lastFrame } = render(React.createElement(MessageStream));
    const out = lastFrame();
    expect(out).toContain('short');
    expect(out).not.toContain('earlier messages hidden');
  });
});
