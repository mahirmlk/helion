export {
  FileStore,
  FileVersionConflictError,
  MissingFileMutationJournalError,
  type FileStat,
  type FileStoreOptions,
} from './store.js';
export type { FileMutationJournal, FileMutationRecord } from './journal.js';
export {
  applyEdit,
  countOccurrences,
  type EditError,
  type EditResult,
  type FileEdit,
} from './edit.js';
export {
  IgnoreMatcher,
  defaultIgnoreRules,
  readGitignoreAt,
  type FileEntry,
  type ListOptions,
} from './ignore.js';
export {
  InvalidPathError,
  PathEscapeError,
  isWithin,
  normalizeRelative,
  resolveReal,
  resolveWithin,
} from './path-jail.js';
export { SpeculativeVfs, type VfsChange } from './speculative-vfs.js';
export { GroundingTracker } from './grounding.js';
export type { TrackedFile, GroundingDiff, FileFingerprint } from './grounding.js';
export {
  acquireWorkspaceLease,
  WorkspaceLeaseHeldError,
  type WorkspaceLease,
} from './workspace-lease.js';
