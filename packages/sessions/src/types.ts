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
  content: string;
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
