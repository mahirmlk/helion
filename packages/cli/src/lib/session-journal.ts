import type { FileMutationJournal, FileStore } from '@helion/fs';
import { SessionMutationJournal, type SessionStore } from '@helion/sessions';
import { invalidateRetrievalIndex } from './retrieval.js';

/**
 * Attaches the session's mutation journal to the built-in tools' FileStore.
 * Besides journaling the pre-image before every mutation (durability), it
 * invalidates the retrieval index: a file changed on disk must not keep
 * being served from the stale index.
 */
export function attachSessionJournal(
  fileStore: FileStore | undefined,
  store: SessionStore,
  sessionId: string,
  cwd: string,
): void {
  if (!fileStore) return;
  const inner = new SessionMutationJournal(store, sessionId);
  const journal: FileMutationJournal = {
    recordPreImage: async (record) => {
      await inner.recordPreImage(record);
      invalidateRetrievalIndex(cwd);
    },
  };
  fileStore.setMutationJournal(journal);
}
