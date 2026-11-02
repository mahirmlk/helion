import { beforeEach, describe, expect, it } from 'vitest';
import { useCliStore } from '../src/state/store.js';

describe('queued inputs', () => {
  beforeEach(() => {
    useCliStore.setState({ queuedInputs: [] });
  });

  it('enqueues in order and shifts from the front', () => {
    const st = useCliStore.getState();
    st.enqueueInput('first');
    st.enqueueInput('second');
    expect(useCliStore.getState().queuedInputs).toEqual(['first', 'second']);
    expect(useCliStore.getState().shiftQueuedInput()).toBe('first');
    expect(useCliStore.getState().shiftQueuedInput()).toBe('second');
    expect(useCliStore.getState().shiftQueuedInput()).toBeNull();
  });

  it('popQueuedInput peels from the back (Esc peel)', () => {
    const st = useCliStore.getState();
    st.enqueueInput('first');
    st.enqueueInput('second');
    expect(useCliStore.getState().popQueuedInput()).toBe('second');
    expect(useCliStore.getState().popQueuedInput()).toBe('first');
    expect(useCliStore.getState().popQueuedInput()).toBeNull();
  });

  it('clearQueuedInputs drops everything and reports the count', () => {
    const st = useCliStore.getState();
    st.enqueueInput('a');
    st.enqueueInput('b');
    expect(useCliStore.getState().clearQueuedInputs()).toBe(2);
    expect(useCliStore.getState().queuedInputs).toEqual([]);
  });

  it('reset clears the queue', () => {
    const st = useCliStore.getState();
    st.enqueueInput('pending');
    st.reset({ sessionId: 's2', model: 'm', providerId: 'p', cwd: '.' });
    expect(useCliStore.getState().queuedInputs).toEqual([]);
  });
});

describe('thinking display', () => {
  beforeEach(() => {
    useCliStore.setState({ messages: [], showThinking: true, running: false });
  });

  it('coalesces consecutive thinking deltas into one flush per tick', async () => {
    useCliStore.getState().applyEvent({ type: 'thinking_delta', delta: 'a' });
    expect(useCliStore.getState().messages).toHaveLength(1);
    useCliStore.getState().applyEvent({ type: 'thinking_delta', delta: 'b' });
    useCliStore.getState().applyEvent({ type: 'thinking_delta', delta: 'c' });
    // Deltas are buffered: nothing beyond the initial block until the flush.
    const before = useCliStore.getState().messages[0];
    expect(before?.kind).toBe('thinking');
    if (before?.kind === 'thinking') expect(before.text).toBe('a');
    await Promise.resolve();
    await Promise.resolve();
    const m = useCliStore.getState().messages[0];
    expect(useCliStore.getState().messages).toHaveLength(1);
    expect(m?.kind).toBe('thinking');
    if (m?.kind === 'thinking') expect(m.text).toBe('abc');
  });

  it('a non-thinking event flushes the buffer before applying', async () => {
    useCliStore.getState().applyEvent({ type: 'thinking_delta', delta: 'partial' });
    useCliStore.getState().applyEvent({
      type: 'session_start',
      session_id: 's',
      model: 'm',
    });
    const thinking = useCliStore.getState().messages[0];
    expect(thinking?.kind).toBe('thinking');
    if (thinking?.kind === 'thinking') expect(thinking.text).toBe('partial');
  });

  it('toggleThinking flips the flag', () => {
    expect(useCliStore.getState().showThinking).toBe(true);
    useCliStore.getState().toggleThinking();
    expect(useCliStore.getState().showThinking).toBe(false);
    useCliStore.getState().toggleThinking();
    expect(useCliStore.getState().showThinking).toBe(true);
  });
});
