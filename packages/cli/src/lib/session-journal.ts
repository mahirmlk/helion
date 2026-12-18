import type { FileMutationJournal, FileStore } from '@helion/fs';
import { SessionMutationJournal, type SessionStore } from '@helion/sessions';
import { invalidateRetrievalIndex } from './retrieval.js';

/**
 * Attaches the session's mutation journal to the built-in tools' FileStore.
 * Besides journaling the pre-image before every mutation (durability), it
 * invalidates the retrieval index: a file changed on disk must not keep
 * being served from the stale index.
 *
 * `sessionId` may be a getter: interactive chat switches sessions in place
 * (resume/new) without restarting, and a journal captured at launch would
 * keep recording mutations under the first session's ID — a cross-session
 * write. The getter form resolves the live session at mutation time.
 */
export function attachSessionJournal(
  fileStore: FileStore | undefined,
  store: SessionStore,
  sessionId: string | (() => string),
  cwd: string,
): void {
  if (!fileStore) return;
  const fixed = typeof sessionId === 'string' ? new SessionMutationJournal(store, sessionId) : null;
  const journal: FileMutationJournal = {
    recordPreImage: async (record) => {
      const owner = fixed ?? new SessionMutationJournal(store, (sessionId as () => string)());
      await owner.recordPreImage(record);
      invalidateRetrievalIndex(cwd);
    },
  };
  fileStore.setMutationJournal(journal);
}
