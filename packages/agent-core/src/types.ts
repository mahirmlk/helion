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
      /** Canonical termination of the assistant turn. Defaults to `'stop'`
       *  when the provider does not report one; persisted with the message so
       *  a reloaded session keeps the metadata. */
      finish_reason: string;
    }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };

export type JSONSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  description?: string;
} & Record<string, unknown>;

/**
 * The answers a permission prompt can return.
 *
 * Only `'allow'`, `'allow_session'` and `'allow_always'` grant execution.
 * Every other value — including anything malformed that arrives over a trust
 * boundary — denies. See `permission-decision.ts`.
 */
export type PermissionAnswer = 'allow' | 'deny' | 'allow_session' | 'allow_always' | 'deny_always';

export type PermissionRequestHandler = (
  request: PermissionAction,
  requestId: string,
) => Promise<PermissionAnswer>;

/**
 * Rules that are injected into the system prompt.
 *
 * `trusted` distinguishes the operator's own project rules from content the
 * *repository* wrote. Repository content is untrusted input: it may describe
 * conventions, but it must not be able to change what the operator asked
 * for, so it is placed after the operator's instructions and clearly
 * marked.
 */
export type AgentRules = {
  /** The rule text. */
  content: string;
  /** Where the rules came from (a file path, usually). */
  source: string;
  /** False for repository-authored rules. */
  trusted: boolean;
  /** Digest of the exact source bytes used to produce this context. */
  digest?: string;
};

export type ToolContext = {
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal: AbortSignal;
  permissions: PermissionEngine;
  provider?: ModelProvider;
  onPermissionRequest?: PermissionRequestHandler;
  /** The parent run's usage tracker, so delegated work (subagents) counts
   *  against the same budget as the parent. */
  usage?: import('./usage.js').UsageTracker;
  /**
   * The files this run has successfully written or edited so far.
   *
   * A tool that selects work proportionally — verification skips the test
   * suite for a documentation-only change — must use this record, not a list
   * supplied in the call's arguments: the model's account of what it changed
   * is not evidence of what it changed.
   */
  changedPaths?: ReadonlyArray<string>;
  /**
   * The actions the agent approved for this call.
   *
   * Present only when the tool declared `planPermissionActions`. A tool that
   * runs commands must run these and nothing else: a plan can change between
   * the approval and the execution.
   */
  approvedActions?: ReadonlyArray<PermissionAction>;
  /** Consume a short-lived authorization for the exact effect before running it. */
  authorizeEffect?: (action: PermissionAction) => Promise<boolean>;
};

/**
 * Structured result of a tool call. Tools may return richer forms than plain
 * text — JSON the model should reason about, base64 images from MCP servers, or
 * structured errors — and the agent flattens them to a string the model sees
 * while the UI can render the structured form.
 */
export type ToolResult =
  | { type: 'text'; content: string; meta?: Readonly<Record<string, string>> }
  | { type: 'json'; data: unknown; meta?: Readonly<Record<string, string>> }
  | { type: 'image'; base64: string; mime_type: string }
  | {
      type: 'error';
      message: string;
      code?: string;
      meta?: Readonly<Record<string, string>>;
    };

/** Convenience constructor for the common plain-text result. */
export function textResult(
  content: string,
  meta?: Readonly<Record<string, string>>,
): ToolResult {
  return meta ? { type: 'text', content, meta } : { type: 'text', content };
}

/** Convenience constructor for a structured JSON result. */
export function jsonResult(
  data: unknown,
  meta?: Readonly<Record<string, string>>,
): ToolResult {
  return meta ? { type: 'json', data, meta } : { type: 'json', data };
}

/** Convenience constructor for an error result (no throw needed). */
export function errorResult(
  message: string,
  code?: string,
  meta?: Readonly<Record<string, string>>,
): ToolResult {
  const base: Extract<ToolResult, { type: 'error' }> = code
    ? { type: 'error', message, code }
    : { type: 'error', message };
  return meta ? { ...base, meta } : base;
}

/**
 * Canonical string form of a `ToolResult`. This is what the model sees in the
 * `tool` message and what the `tool_result` event carries as `output`; the
 * structured form stays available for UI rendering.
 */
export function stringifyToolResult(result: ToolResult | string): string {
  if (typeof result === 'string') return result;
  switch (result.type) {
    case 'text':
      return result.content;
    case 'json':
      return typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2);
    case 'image':
      return `[image: ${result.mime_type}] (${result.base64.length} base64 chars)`;
    case 'error':
      return result.code ? `${result.message} (${result.code})` : result.message;
  }
}

/** True when the tool result is an error (drives `is_error` on the event). */
export function isErrorToolResult(result: ToolResult | string): boolean {
  return typeof result !== 'string' && result.type === 'error';
}

/**
 * Where a tool came from.
 *
 * A tool that arrives from outside the process — an MCP server, a plugin, a
 * subagent — is not the same thing as a built-in, even though they share one
 * interface. The origin travels with the tool so the permission engine, the
 * approval prompt and the audit record can tell them apart.
 */
export type ToolOrigin = 'builtin' | 'mcp' | 'plugin' | 'skill' | 'subagent' | 'external';

export type Tool = {
  name: string;
  description: string;
  parameters: JSONSchema;
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
  tags?: ReadonlyArray<string>;
  /** Where the tool came from. Defaults to `builtin`. */
  origin?: ToolOrigin;
  /**
   * The specific source it came from — an MCP server id, a plugin name.
   * Together with the tool name this identifies the provider of a call.
   */
  source?: string;
  /** The tool consumes its grant immediately before each external effect. */
  authorizeEffectAtExecution?: boolean;
  /**
   * The actions this call will perform, when they cannot be derived from the
   * call's arguments.
   *
   * The verification tool runs the project's own scripts, so what it will run
   * is not in `args`. The agent asks this hook for the actions, then runs the
   * normal permission flow for each one: the prompt names the actual command,
   * the decision is remembered, and the request and its outcome appear in the
   * event stream. The tool must not ask for permission itself — that would
   * bypass the events the host uses to surface the request.
   *
   * An empty list means the call performs no action that needs permission.
   * The hook runs before the call and must not mutate anything.
   */
  planPermissionActions?: (
    args: unknown,
    ctx: ToolContext,
  ) => Promise<ReadonlyArray<PermissionAction>> | ReadonlyArray<PermissionAction>;
};

/**
 * The action a tool call is asking for.
 *
 * `tool` carries the originating tool name when one is known. It lets a rule
 * distinguish `Edit(...)` from `Write(...)` while still letting a
 * category-level rule (`Write(...)`) cover every tool in the category — a
 * deny rule for `Write(/etc/*)` must keep covering edits.
 *
 * `sensitive` marks a file action on a file that conventionally holds a
 * secret (`.env`, a private key, …). Such an action is never allowed by
 * default: it has to be named explicitly.
 */
export type PermissionAction =
  | {
      kind: 'file_read';
      path: string;
      tool?: string;
      sensitive?: boolean;
      origin?: ToolOrigin;
      argsDigest?: string;
    }
  | {
      kind: 'file_write';
      path: string;
      tool?: string;
      sensitive?: boolean;
      origin?: ToolOrigin;
      argsDigest?: string;
    }
  | {
      kind: 'shell';
      command: string;
      cwd: string;
      tool?: string;
      origin?: ToolOrigin;
      argsDigest?: string;
    }
  | { kind: 'network'; url: string; tool?: string; origin?: ToolOrigin; argsDigest?: string }
  | {
      kind: 'subagent';
      tool: string;
      task: string;
      origin?: ToolOrigin;
      argsDigest?: string;
    }
  | {
      kind: 'other';
      tool: string;
      origin?: ToolOrigin;
      source?: string;
      /**
       * The arguments the tool was called with.
       *
       * An unrecognised tool — usually an MCP server's or a plugin's — gives
       * the user nothing else to judge the call by, so the arguments are
       * part of the request.
       */
      args?: unknown;
      argsDigest?: string;
    };

export type PermissionDecision = 'allow' | 'deny' | 'ask';
export type PermissionScope = 'once' | 'session' | 'always';

/**
 * Where a permission decision came from.
 *
 * `rule` names the operator rule that matched; `remembered` is a decision the
 * user made earlier in this session or an always-allow store; `user` is the
 * answer to this prompt; `default` is the engine's built-in posture; `engine`
 * is an embedding-provided engine that does not expose its internals.
 */
export type PermissionSourceKind = 'rule' | 'remembered' | 'user' | 'default' | 'engine';

export type PermissionSource = {
  kind: PermissionSourceKind;
  /** Short human-readable origin, e.g. the rule text or `default:write`. */
  label: string;
  /** The exact rule, when the source is a rule. */
  rule?: string;
};

export type PermissionExplanation = {
  decision: PermissionDecision;
  source: PermissionSource;
  /** The raw answer when a user prompt produced the decision. */
  answer?: PermissionAnswer;
  /** The persistence scope implied by the answer. */
  scope?: PermissionScope;
};

export interface PermissionEngine {
  check(action: PermissionAction): Promise<PermissionDecision>;
  /** Recheck current policy without prompting before a remembered grant is used. */
  revalidate?(action: PermissionAction): Promise<PermissionDecision>;
  /** Changes whenever the engine's effective policy changes. */
  policyVersion?(): string;
  /**
   * Optional richer form of `check`. Engines that can identify the rule or
   * remembered decision should implement this so the run trace and audit log
   * can say *why* an action was allowed or denied.
   */
  explain?(action: PermissionAction): Promise<PermissionExplanation>;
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
