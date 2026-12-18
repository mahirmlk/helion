import type { FileMutationJournal, FileStore } from '@helion/fs';
import type { SessionStore } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import { attachSessionJournal } from '../src/lib/session-journal.js';
import { useCliStore } from '../src/state/store.js';

function fakeStore(recorded: string[]): SessionStore {
  return {
    appendFileSnapshot: async (sessionId: string) => {
      recorded.push(sessionId);
    },
  } as unknown as SessionStore;
}

function fakeFileStore(captured: { journal?: FileMutationJournal }): FileStore {
  return {
    setMutationJournal: (journal: FileMutationJournal) => {
      captured.journal = journal;
    },
  } as unknown as FileStore;
}

const record = {
  path: 'src/a.ts',
  prevContent: 'before',
  nextContent: 'after',
} as Parameters<FileMutationJournal['recordPreImage']>[0];

describe('attachSessionJournal session binding (HELION_TUI §2)', () => {
  it('getter form journals under the active session after a switch', async () => {
    const recorded: string[] = [];
    const captured: { journal?: FileMutationJournal } = {};
    let activeId = 'sess-A';
    attachSessionJournal(fakeFileStore(captured), fakeStore(recorded), () => activeId, '/tmp/ws');
    expect(captured.journal).toBeDefined();
    await captured.journal!.recordPreImage(record);
    activeId = 'sess-B';
    await captured.journal!.recordPreImage(record);
    expect(recorded).toEqual(['sess-A', 'sess-B']);
  });

  it('string form keeps the fixed session (headless/run paths)', async () => {
    const recorded: string[] = [];
    const captured: { journal?: FileMutationJournal } = {};
    attachSessionJournal(fakeFileStore(captured), fakeStore(recorded), 'sess-fixed', '/tmp/ws');
    await captured.journal!.recordPreImage(record);
    expect(recorded).toEqual(['sess-fixed']);
  });
});

describe('cycleModel identity (HELION_TUI §2)', () => {
  it('advances by (providerId, model), not model name alone', () => {
    useCliStore.setState({
      model: 'shared-name',
      providerId: 'provider-b',
      modelCycle: [
        { model: 'shared-name', providerId: 'provider-a' },
        { model: 'shared-name', providerId: 'provider-b' },
        { model: 'other', providerId: 'provider-b' },
      ],
    });
    const next = useCliStore.getState().cycleModel();
    expect(next).toEqual({ model: 'other', providerId: 'provider-b' });
    expect(useCliStore.getState().providerId).toBe('provider-b');
  });

  it('returns null with fewer than two configured models', () => {
    useCliStore.setState({
      model: 'only',
      providerId: 'p',
      modelCycle: [{ model: 'only', providerId: 'p' }],
    });
    expect(useCliStore.getState().cycleModel()).toBeNull();
  });
});
