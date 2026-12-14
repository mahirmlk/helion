import type { Message, ToolCall } from '@helion/agent-core';

export type SessionMetadata = {
  id: string;
  title: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  summary?: string;
  /** Git branch the session started on (base for merge). */
  originalBranch?: string;
  /** Git branch the session is currently on (the working branch). */
  currentBranch?: string;
  /** Pinned sessions sort first in `/sessions` and survive pruning. */
  pinned?: boolean;
};

export type SessionRecord = {
  metadata: SessionMetadata;
  messages: Message[];
  fileJournal: FileJournalEntry[];
  compactionEvents: CompactionEvent[];
};

export type FileJournalEntry = {
  seq: number;
  path: string;
  /** The content before the mutation (the pre-image `/undo` restores). */
  content: string;
  /** False when the target did not exist before the mutation. Legacy entries default to true. */
  previousExists?: boolean;
  /**
   * The content the mutation wrote (the post-image), when the recording
   * journal provided it. Undo/redo verify the file still holds this state
   * before restoring, so a later change is reported as a conflict instead
   * of being clobbered.
   */
  nextContent?: string;
  /** False when the target did not exist after the mutation; absent for legacy snapshots. */
  nextExists?: boolean;
  recordedAt: number;
};

export type CompactionEvent = {
  seq: number;
  beforeTokens: number;
  afterTokens: number;
  summary: string;
  recordedAt: number;
};

export type CreateOptions = {
  id?: string;
  title?: string;
  cwd?: string;
  model?: string;
  originalBranch?: string;
  currentBranch?: string;
};

export type { Message, ToolCall };
