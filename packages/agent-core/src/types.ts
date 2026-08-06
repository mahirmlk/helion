import type { ModelProvider } from './provider.js';

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { kind: 'base64' | 'url'; data: string; mime_type: string } };

export type ToolCall = {
  id: string;
  name: string;
  arguments: unknown;
};

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentBlock[] }
  | {
      role: 'assistant';
      content: string;
      tool_calls?: ToolCall[];
      finish_reason?: string;
    }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };

export type JSONSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  description?: string;
} & Record<string, unknown>;

export type PermissionRequestHandler = (
  request: PermissionAction,
  requestId: string,
) => Promise<'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always'>;

export type ToolContext = {
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal: AbortSignal;
  permissions: PermissionEngine;
  provider?: ModelProvider;
  onPermissionRequest?: PermissionRequestHandler;
};

export type ToolResult = string;

export type Tool = {
  name: string;
  description: string;
  parameters: JSONSchema;
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
  tags?: ReadonlyArray<string>;
};

export type PermissionAction =
  | { kind: 'file_read'; path: string }
  | { kind: 'file_write'; path: string }
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'network'; url: string }
  | { kind: 'subagent'; tool: string; task: string };

export type PermissionDecision = 'allow' | 'deny' | 'ask';
export type PermissionScope = 'once' | 'session' | 'always';

export interface PermissionEngine {
  check(action: PermissionAction): PermissionDecision | Promise<PermissionDecision>;
  remember?(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void;
}

export function isMessage(value: unknown): value is Message {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as { role?: unknown };
  return m.role === 'system' || m.role === 'user' || m.role === 'assistant' || m.role === 'tool';
}

export function isToolCall(value: unknown): value is ToolCall {
  if (typeof value !== 'object' || value === null) return false;
  const t = value as { id?: unknown; name?: unknown; arguments?: unknown };
  return typeof t.id === 'string' && typeof t.name === 'string';
}
