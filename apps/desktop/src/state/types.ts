import type { AgentEvent, Tool } from '@helion/agent-core';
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
};

export type PendingPermission = {
  requestId: string;
  tool: string;
  detail: string;
  reason: string;
  receivedAt: number;
  command?: string | undefined;
  cwd?: string | undefined;
  path?: string | undefined;
  destructive?: boolean | undefined;
};

export type UsageSnapshot = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type OpenFile = {
  path: string;
  content: string;
  dirty: boolean;
  loadedAt: number;
};

export type SidebarProject = {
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
