import type { FileMutationJournal, FileMutationRecord } from '@helion/fs';
import type { SessionStore } from './index.js';

/**
 * The session-backed mutation journal: the FileStore hands it every file
 * mutation's pre-image *before* the bytes move, and the record lands in the
 * session's file journal — the same log undo/redo restore from.
 *
 * A rejection here vetoes the mutation (the FileStore refuses to write), so
 * the journal's durability is a precondition of the mutation, not a
 * best-effort note after the fact.
 */
export class SessionMutationJournal implements FileMutationJournal {
  constructor(
    private readonly store: SessionStore,
    private readonly sessionId: string,
  ) {}

  async recordPreImage(record: FileMutationRecord): Promise<void> {
    await this.store.appendFileSnapshot(this.sessionId, {
      path: record.path,
      content: record.prevContent ?? '',
      previousExists: record.prevContent !== null,
      ...(record.nextContent !== null ? { nextContent: record.nextContent } : {}),
      nextExists: record.nextContent !== null,
    });
  }
}
