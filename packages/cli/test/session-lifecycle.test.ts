import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileMutationJournal, FileStore } from '@helion/fs';
import { SessionStore, defaultSessionTitle } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import { attachSessionJournal } from '../src/lib/session-journal.js';
import { outcomeForTerminal } from '../src/lib/turn-outcome.js';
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

describe('default session title (COMMAND_QA §3)', () => {
  it('formats date + short id and never says Untitled', async () => {
    const title = defaultSessionTitle('sess_abcxyz789', new Date(2026, 0, 5));
    expect(title).toMatch(/^Session · .+ · xyz789$/);
    expect(title).not.toContain('Untitled');

    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-title-'));
    const store = new SessionStore(dir);
    try {
      const rec = await store.create({ id: 'sess_abcxyz789', cwd: dir, model: 'm' });
      expect(rec.metadata.title).toMatch(/^Session · .+ · xyz789$/);
      const listed = await store.list();
      expect(listed[0]?.title).toBe(rec.metadata.title);
    } finally {
      await store.close();
    }
  });
});

describe('outcomeForTerminal derivation', () => {
  it('maps reasons and verification status without inventing success', () => {
    expect(outcomeForTerminal('completed', 'passed')).toEqual({
      kind: 'completed',
      reason: 'completed',
      checks: 'passed',
    });
    expect(outcomeForTerminal('completed', null).checks).toBe('none');
    expect(outcomeForTerminal('completed', 'weird').checks).toBe('none');
    expect(outcomeForTerminal('aborted', 'passed').kind).toBe('aborted');
    expect(outcomeForTerminal('limit', null).kind).toBe('limit');
    expect(outcomeForTerminal('plan', null).kind).toBe('plan');
    expect(outcomeForTerminal('boom', null)).toEqual({
      kind: 'error',
      reason: 'boom',
      checks: 'none',
    });
  });
});

describe('recordOutcome persistence (SHIP §7.1)', () => {
  it('round-trips through list() and survives reopen', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-outcome-'));
    const first = new SessionStore(dir);
    await first.create({ id: 'sess_outcome1', cwd: dir, model: 'm', title: 'T' });
    await first.recordOutcome('sess_outcome1', {
      kind: 'completed',
      reason: 'completed',
      checks: 'passed',
      at: 12345,
    });
    await first.close();

    const reopened = new SessionStore(dir);
    try {
      const listed = await reopened.list();
      expect(listed).toHaveLength(1);
      expect(listed[0]?.lastOutcome).toBe('completed');
      expect(listed[0]?.lastOutcomeReason).toBe('completed');
      expect(listed[0]?.lastChecks).toBe('passed');
      expect(listed[0]?.lastOutcomeAt).toBe(12345);
    } finally {
      await reopened.close();
    }
  });

  it('leaves legacy rows without fabricated outcomes', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-outcome-legacy-'));
    const store = new SessionStore(dir);
    try {
      await store.create({ id: 'sess_legacy1', cwd: dir, model: 'm', title: 'Old' });
      const listed = await store.list();
      expect(listed[0]?.lastOutcome).toBeUndefined();
      expect(listed[0]?.lastChecks).toBeUndefined();
    } finally {
      await store.close();
    }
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
