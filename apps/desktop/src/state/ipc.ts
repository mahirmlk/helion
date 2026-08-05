import type { AgentEvent } from '@helion/agent-core';
import { invoke } from '@tauri-apps/api/core';
import { type UnlistenFn, listen } from '@tauri-apps/api/event';

export type IpcError = { message: string; code?: string };

export type AppInfo = {
  name: string;
  version: string;
  identifier: string;
  rustVersion: string;
  sandboxStatus: SandboxStatus;
};

export type SandboxStatus = {
  backend: 'MacosSeatbelt' | 'LinuxBubblewrap' | 'WindowsAppContainer' | 'None';
  allowNetwork: boolean;
  policyPath: string;
  policyLoaded: boolean;
};

export type IpcSessionInfo = {
  id: string;
  model: string;
  cwd: string;
  startedAt: number;
};

export type PermissionDecision = 'allow' | 'deny';

export type StartSessionRequest = {
  cwd: string;
  env?: Record<string, string>;
  model?: string;
  plan?: boolean;
};

export type SendStdinLine =
  | { type: 'user_message'; content: string }
  | { type: 'abort' }
  | { type: 'permission_decision'; request_id: string; decision: 'allow' | 'deny' };

export type DirEntry = {
  name: string;
  path: string;
  kind: 'File' | 'Directory' | 'Symlink' | 'Other';
  size: number;
  modifiedMs: number;
};

export type FileRead = {
  path: string;
  size: number;
  modifiedMs: number;
  text: string;
};

export type FileStat = {
  path: string;
  size: number;
  modifiedMs: number;
  isDir: boolean;
  isFile: boolean;
};

export type SessionMetadata = {
  id: string;
  title: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  summary: string | null;
};

export type ChatMessageRecord = {
  role: string;
  content: string;
  toolCallId: string | null;
  name: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: unknown }> | null;
  finishReason: string | null;
};

export type SessionFile = {
  version: number;
  metadata: SessionMetadata;
  messages: ChatMessageRecord[];
};

export type WatchEvent = { path: string; kind: string };

export async function startSession(req: StartSessionRequest): Promise<IpcSessionInfo> {
  const res = await invoke<{ session_id: string; model: string }>('start_session', { req });
  return {
    id: res.session_id,
    model: res.model,
    cwd: req.cwd,
    startedAt: Date.now(),
  };
}

export async function sendStdin(sessionId: string, line: SendStdinLine): Promise<void> {
  await invoke<void>('send_stdin', {
    req: { session_id: sessionId, line },
  });
}

export async function stopSession(): Promise<void> {
  await invoke<void>('stop_session');
}

export async function resolvePermission(
  sessionId: string,
  requestId: string,
  decision: PermissionDecision,
): Promise<void> {
  await invoke<void>('resolve_permission', {
    req: { session_id: sessionId, request_id: requestId, decision },
  });
}

export async function listDir(root: string, relative?: string): Promise<DirEntry[]> {
  return invoke<DirEntry[]>('list_dir', { root, relative: relative ?? null });
}

export async function readFile(root: string, relative: string): Promise<FileRead> {
  return invoke<FileRead>('read_file', { root, relative });
}

export async function writeFile(
  root: string,
  relative: string,
  content: string,
): Promise<FileStat> {
  return invoke<FileStat>('write_file', { root, relative, content });
}

export async function statFile(root: string, relative: string): Promise<FileStat> {
  return invoke<FileStat>('stat_file', { root, relative });
}

export async function listSessions(cwd: string): Promise<SessionMetadata[]> {
  return invoke<SessionMetadata[]>('list_sessions', { cwd });
}

export async function getSession(cwd: string, id: string): Promise<SessionFile | null> {
  return invoke<SessionFile | null>('get_session', { cwd, id });
}

export async function deleteSession(cwd: string, id: string): Promise<boolean> {
  return invoke<boolean>('delete_session', { cwd, id });
}

export async function restartWatcher(cwd: string): Promise<void> {
  await invoke<void>('restart_watcher', { cwd });
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('get_app_info');
}

export async function getSandboxStatus(): Promise<SandboxStatus> {
  return invoke<SandboxStatus>('get_sandbox_status');
}

export async function ping(): Promise<string> {
  return invoke<string>('ping');
}

export async function subscribeToAgentEvents(
  handler: (ev: AgentEvent) => void,
): Promise<UnlistenFn> {
  return listen<AgentEvent>('agent://event', (e) => handler(e.payload));
}

export async function subscribeToFileChanges(
  handler: (ev: WatchEvent) => void,
): Promise<UnlistenFn> {
  return listen<WatchEvent>('fs://change', (e) => handler(e.payload));
}

export function formatUserMessage(content: string): SendStdinLine {
  return { type: 'user_message', content };
}

export function formatAbortMessage(): SendStdinLine {
  return { type: 'abort' };
}

export function formatPermissionDecision(
  requestId: string,
  decision: PermissionDecision,
): SendStdinLine {
  return { type: 'permission_decision', request_id: requestId, decision };
}

type PermissionRequiredEvent = Extract<AgentEvent, { type: 'permission_required' }>;
type TextDeltaEvent = Extract<AgentEvent, { type: 'text_delta' }>;
type ToolCallStartEvent = Extract<AgentEvent, { type: 'tool_call_start' }>;
type ToolCallEndEvent = Extract<AgentEvent, { type: 'tool_call_end' }>;
type ToolResultEvent = Extract<AgentEvent, { type: 'tool_result' }>;
type SessionEndEvent = Extract<AgentEvent, { type: 'session_end' }>;
type ErrorEvent = Extract<AgentEvent, { type: 'error' }>;
type UsageEvent = Extract<AgentEvent, { type: 'usage' }>;
type CompactionEvent = Extract<AgentEvent, { type: 'compaction' }>;
type PlanProposedEvent = Extract<AgentEvent, { type: 'plan_proposed' }>;

export function isPermissionRequired(ev: AgentEvent): ev is PermissionRequiredEvent {
  return ev.type === 'permission_required';
}

export function isTextDelta(ev: AgentEvent): ev is TextDeltaEvent {
  return ev.type === 'text_delta';
}

export function isToolCallStart(ev: AgentEvent): ev is ToolCallStartEvent {
  return ev.type === 'tool_call_start';
}

export function isToolCallEnd(ev: AgentEvent): ev is ToolCallEndEvent {
  return ev.type === 'tool_call_end';
}

export function isToolResult(ev: AgentEvent): ev is ToolResultEvent {
  return ev.type === 'tool_result';
}

export function isSessionEnd(ev: AgentEvent): ev is SessionEndEvent {
  return ev.type === 'session_end';
}

export function isError(ev: AgentEvent): ev is ErrorEvent {
  return ev.type === 'error';
}

export function isUsage(ev: AgentEvent): ev is UsageEvent {
  return ev.type === 'usage';
}

export function isCompaction(ev: AgentEvent): ev is CompactionEvent {
  return ev.type === 'compaction';
}

export function isPlanProposed(ev: AgentEvent): ev is PlanProposedEvent {
  return ev.type === 'plan_proposed';
}
