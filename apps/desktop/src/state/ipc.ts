import type { AgentEvent } from '@helion/agent-core';
import { invoke } from '@tauri-apps/api/core';
import { type UnlistenFn, listen } from '@tauri-apps/api/event';
import {
  type StoreMetadata,
  type StoreRecord,
  toChatMessageRecord,
  toSessionMetadata,
} from './session-adapter.js';
import type { ChatMessageRecord, SessionMetadata } from './types.js';

export type IpcError = { message: string; code?: string };

export type AppInfo = {
  name: string;
  version: string;
  identifier: string;
  rustVersion: string;
  sandboxStatus: SandboxStatus;
};

export type SandboxStatus = {
  backend:
    | 'MacosSeatbelt'
    | 'LinuxBubblewrap'
    | 'WindowsAppContainer'
    | 'WindowsJobObject'
    | 'None';
  shellAllowed: boolean;
  /** The human-readable name of the mechanism. */
  backendName: string;
  /** What the mechanism actually enforces — not what it is called. */
  guarantee: string;
  allowNetwork: boolean;
  policyPath: string;
  policyLoaded: boolean;
};

export type IpcSessionInfo = {
  id: string;
  model: string;
  cwd: string;
  startedAt: number;
  /** Committed session generation; events carry the same value. */
  generation: number;
  /** Mode the bridge accepted for this session (echoed, never assumed). */
  plan: boolean;
};

/** Distinct readiness facts about the sidecar (see bridge.rs). */
export type SidecarStatus = {
  binaryPresent: boolean;
  connected: boolean;
  ready: boolean;
  sessionId: string | null;
  generation: number;
};

export type PermissionDecision = 'allow' | 'deny' | 'allow_always';

export type StartSessionRequest = {
  cwd: string;
  model?: string;
  plan?: boolean;
  /** Reattach an existing stored session instead of generating a new id. */
  sessionId?: string;
};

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

export type { ChatMessageRecord, SessionMetadata } from './types.js';

export type SessionFile = {
  version: number;
  metadata: SessionMetadata;
  messages: ChatMessageRecord[];
};

export type WatchEvent = { path: string; kind: string; generation?: number | undefined };

export async function startSession(req: StartSessionRequest): Promise<IpcSessionInfo> {
  const res = await invoke<{
    session_id: string;
    model: string;
    generation: number;
    plan: boolean;
  }>('start_session', { req });
  return {
    id: res.session_id,
    model: res.model,
    cwd: req.cwd,
    startedAt: Date.now(),
    generation: res.generation,
    plan: res.plan,
  };
}

export async function sendUserMessage(sessionId: string, content: string): Promise<void> {
  await invoke<void>('send_user_message', {
    req: { session_id: sessionId, content },
  });
}

export async function grantPermission(
  sessionId: string,
  requestId: string,
  decision: PermissionDecision,
): Promise<void> {
  await invoke<void>('grant_permission', {
    req: { session_id: sessionId, request_id: requestId, decision },
  });
}

export async function switchModel(sessionId: string, model: string): Promise<void> {
  await invoke<void>('switch_model', {
    req: { session_id: sessionId, model },
  });
}

export async function revokeProjectPermissions(cwd: string): Promise<string> {
  return invoke<string>('revoke_project_permissions', { cwd });
}

export async function stopSession(sessionId: string): Promise<void> {
  await invoke<void>('stop_session', { req: { session_id: sessionId } });
}

export async function listDir(root: string, relative?: string): Promise<DirEntry[]> {
  return invoke<DirEntry[]>('list_dir', { root, relative: relative ?? null });
}

export async function readFile(root: string, relative: string): Promise<FileRead> {
  return invoke<FileRead>('read_file', { root, relative });
}

export async function statFile(root: string, relative: string): Promise<FileStat> {
  return invoke<FileStat>('stat_file', { root, relative });
}

export async function listSessions(cwd: string): Promise<SessionMetadata[]> {
  const raw = await invoke<StoreMetadata[]>('list_sessions', { cwd });
  return (raw ?? []).map(toSessionMetadata);
}

export async function getSession(cwd: string, id: string): Promise<SessionFile | null> {
  const raw = await invoke<StoreRecord | null>('get_session', { cwd, id });
  if (!raw) return null;
  return {
    version: 1,
    metadata: toSessionMetadata(raw.metadata),
    messages: (raw.messages ?? []).map(toChatMessageRecord),
  };
}

/** Redacted pre-session review snapshot (HELION_SHIP §7.2). */
export type ProjectReviewSnapshot = {
  cwd: string;
  rules: {
    sources: Array<{ path: string; present: boolean }>;
    active: { source: string; trusted: boolean; digestShort: string; truncated: boolean } | null;
  };
  hooks: {
    user: { present: boolean; events: string[] };
    project: { present: boolean; allowed: boolean; events: string[] };
  };
  endpoint: {
    providerId: string;
    model: string;
    host: string | null;
    source: string;
    sourcePath: string | null;
  };
  permissions: {
    sources: Array<{ kind: string; applied: boolean; file: string | null }>;
  };
  trust: { state: 'trusted' | 'untrusted' | 'not-configured'; fingerprintShort: string | null };
};

export async function getProjectReview(cwd: string): Promise<ProjectReviewSnapshot> {
  return invoke<ProjectReviewSnapshot>('get_project_review', { cwd });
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

/** Branch (or short detached commit) from local `.git` metadata, or null. */
export async function getGitBranch(cwd: string): Promise<string | null> {
  return invoke<string | null>('get_git_branch', { cwd });
}

/** Host responsiveness only; says nothing about the sidecar. */
export async function ping(): Promise<string> {
  return invoke<string>('ping');
}

export async function getSidecarStatus(): Promise<SidecarStatus> {
  return invoke<SidecarStatus>('sidecar_status');
}

export async function subscribeToAgentEvents(
  handler: (ev: DesktopAgentEvent) => void,
): Promise<UnlistenFn> {
  return listen<DesktopAgentEvent>('agent://event', (e) => handler(e.payload));
}

export type DesktopAgentEvent = AgentEvent & { session_id?: string; generation?: number };

export async function subscribeToFileChanges(
  handler: (ev: WatchEvent) => void,
): Promise<UnlistenFn> {
  return listen<WatchEvent>('fs://change', (e) => handler(e.payload));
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
