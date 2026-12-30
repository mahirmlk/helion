import type { ArtifactsState } from './slices/artifacts.js';
import type { ChatState } from './slices/chat.js';
import type { ComposerState } from './slices/composer.js';
import type { EditorState } from './slices/editor.js';
import type { FilesState } from './slices/files.js';
import type { NavigationState } from './slices/navigation.js';
import type { NotificationsState } from './slices/notifications.js';
import type { OverlaysState } from './slices/overlays.js';
import type { SettingsState } from './slices/settings.js';
import type { TasksState } from './slices/tasks.js';
import type { TerminalState } from './slices/terminal.js';
import type { WorkspaceState } from './slices/workspace.js';

export type ChatMessageRole =
  | 'user'
  | 'assistant'
  | 'system'
  | 'tool'
  | 'error'
  | 'info'
  | 'permission'
  | 'thinking';

export type ChatMessage = {
  id: string;
  role: ChatMessageRole;
  text: string;
  streaming?: boolean;
  toolName?: string;
  requestId?: string;
  createdAt: number;
  /**
   * The steps of a proposed plan, with their progress.
   *
   * The plan's steps change state while the plan runs, so they are kept on
   * the message rather than baked into its text.
   */
  planSteps?: PlanStepProgress[];
};

export type PlanStepProgress = {
  id: string;
  tool: string;
  status: 'pending' | 'running' | 'done' | 'error';
};

export type SessionMetadata = {
  id: string;
  title: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  summary: string | null;
  /** Persisted last-turn outcome (completed|plan|aborted|limit|error). */
  lastOutcome?: string | null;
  /** Persisted verification summary for a completed turn. */
  lastChecks?: string | null;
};

export type ChatMessageRecord = {
  role: string;
  content: string;
  toolCallId: string | null;
  name: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: unknown }> | null;
  finishReason: string | null;
};

export type PendingPermission = {
  requestId: string;
  actionKey: string;
  tool: string;
  detail: string;
  reason: string;
  receivedAt: number;
  workspace?: string | undefined;
  origin?: 'builtin' | 'mcp' | 'plugin' | 'skill' | 'subagent' | 'external' | undefined;
  source?: string | undefined;
  argsJson?: string | undefined;
  command?: string | undefined;
  cwd?: string | undefined;
  path?: string | undefined;
  destructive?: boolean | undefined;
};

export type UsageSnapshot = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costUsd: number;
  tokenSource: 'provider' | 'estimated' | 'mixed';
  costSource: 'catalog_estimate' | 'unavailable';
};

export type OpenFile = {
  path: string;
  content: string;
  dirty: boolean;
  loadedAt: number;
};

export type SidebarProject = {
  pinned?: boolean;
  path: string;
  name: string;
  sessionCount: number;
  lastOpenedAt: number;
};

export type AppStore = ChatState &
  WorkspaceState &
  NavigationState &
  ComposerState &
  FilesState &
  EditorState &
  TerminalState &
  ArtifactsState &
  TasksState &
  SettingsState &
  OverlaysState &
  NotificationsState;
