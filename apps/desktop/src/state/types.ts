import type { AgentEvent, Tool } from '@helion/agent-core';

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

export type SessionState = {
  id: string | null;
  model: string | null;
  cwd: string;
  messages: ChatMessage[];
  running: boolean;
  error: string | null;
  pendingPermission: PendingPermission | null;
  lastUsage: UsageSnapshot | null;
};

export type PendingPermission = {
  requestId: string;
  tool: string;
  detail: string;
  reason: string;
  receivedAt: number;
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

export type AppStore = SessionState & {
  tools: Tool[];
  projects: SidebarProject[];
  openFile: OpenFile | null;
  applyEvent(ev: AgentEvent): void;
  startSession(cwd: string, model?: string): Promise<void>;
  stopSession(): Promise<void>;
  sendUserMessage(text: string): Promise<void>;
  resolveCurrentPermission(decision: 'allow' | 'deny'): Promise<void>;
  switchToModel(model: string): Promise<void>;
  setOpenFile(file: OpenFile | null): void;
  refreshSessions(): Promise<void>;
  reset(): void;
};
