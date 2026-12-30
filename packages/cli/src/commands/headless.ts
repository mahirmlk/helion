import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import type {
  Agent,
  AgentEvent,
  AgentRules,
  Message,
  ModelProvider,
  PermissionAnswer,
  PermissionEngine,
  Tool,
} from '@helion/agent-core';
import { buildAgent } from '@helion/context';
import { IpcServer } from '@helion/daemon';
import { WorkspaceLeaseHeldError, acquireWorkspaceLease } from '@helion/fs';
import { StaticPermissionEngine } from '@helion/permissions';
import type { SessionStore } from '@helion/sessions';
import { builtInFileStore } from '../lib/built-in-tools.js';
import { createEditGhostCallbacks } from '../lib/edit-ghost.js';
import { workspaceLeaseDir } from '../lib/paths.js';
import { attachSessionJournal } from '../lib/session-journal.js';
import { outcomeForTerminal } from '../lib/turn-outcome.js';

export type HeadlessOptions = {
  provider: ModelProvider;
  /** Rebuild `provider` for a new model id (used by `switch_model`). */
  providerFactory?: (modelHint?: string) => Promise<ModelProvider | null>;
  tools: Tool[];
  systemPrompt: string;
  cwd: string;
  dataDir?: string;
  leaseDirectory?: string;
  env: Readonly<Record<string, string>>;
  /** Project rules injected after the operator's system prompt. */
  rules?: AgentRules;
  /** Ranked repository map prepended to the system prompt. */
  repoMap?: string;
  initialPrompt?: string;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  signal?: AbortSignal;
  /**
   * When set, serve the agent over IPC instead of stdio: bind a Unix domain
   * socket (or Named Pipe on Windows) at this path, encode every AgentEvent as
   * a MessagePack frame, and accept MessagePack-encoded StdinMessage frames.
   */
  ipc?: string;
  /**
   * Shared secret an IPC client must present before the sidecar routes
   * anything to it. Defaults to `HELION_IPC_TOKEN` from the environment, and
   * to a freshly generated token when that is unset.
   */
  ipcAuthToken?: string;
  /**
   * The permission engine for this run. Defaults to a read-only engine.
   */
  permissions?: PermissionEngine;
  /**
   * The session store that keeps the conversation between turns.
   *
   * With a store, the agent rebuilds the history from the persisted messages
   * on every turn, so the model sees the previous assistant and tool
   * messages. Without one, the transport keeps an in-memory history.
   */
  sessionStore?: SessionStore;
  /** The session id the conversation is stored under. */
  sessionId?: string;
  /** Plan mode: propose tools, never execute (constructs a PlanAgent). */
  plan?: boolean;
};

/**
 * Rebuilds the model-visible history from the event stream.
 *
 * Used when no session store is available: the transport still has to send
 * the previous assistant and tool messages back to the model, or every turn
 * would start from nothing. With a store, the transcript comes from there
 * and the builder's messages are drained and dropped.
 *
 * The message order matches what the agent produces: the assistant message
 * (carrying its tool calls) first, then the tool results that answer them.
 */
export { HistoryBuilder } from '../lib/history-builder.js';
import { HistoryBuilder } from '../lib/history-builder.js';

/**
 * The shared secret an IPC client must present.
 *
 * The socket path is not a secret — it is derived from the process id and can
 * be listed by any local process — so the handshake is authenticated with a
 * 32-byte secret. The Desktop host passes it in `HELION_IPC_TOKEN`; a
 * hand-started sidecar gets a generated token, which is written to stderr so
 * the operator can read it.
 */
export function resolveIpcAuthToken(
  env: Readonly<Record<string, string | undefined>>,
  explicit?: string,
): string {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  const fromEnv = env.HELION_IPC_TOKEN;
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv;
  return randomBytes(32).toString('hex');
}

export type StdinMessage =
  | { type: 'user_message'; content: string }
  | { type: 'abort' }
  | { type: 'permission_decision'; request_id: string; decision: 'allow' | 'deny' | 'allow_always' }
  | { type: 'switch_model'; model: string };
export class HeadlessProtocolError extends Error {
  constructor(
    public readonly stdinLine: string,
    parseError: unknown,
  ) {
    super(
      `invalid stdin message: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
    );
    this.name = 'HeadlessProtocolError';
  }
}

type PendingPermission = {
  resolve: (decision: 'allow' | 'deny' | 'allow_always') => void;
};

type RouteContext = {
  queue: StdinMessage[];
  wakeup: Wakeup;
  pendingPermissions: Map<string, PendingPermission>;
  stderr: NodeJS.WritableStream;
  /** Abort the run immediately (the queue is only drained between turns). */
  abort: () => void;
};

function routeMessage(msg: StdinMessage, ctx: RouteContext): void {
  if (msg.type === 'abort') {
    // Abort *now*, not when the queue is drained: the loop is usually
    // blocked inside `agent.run()`, so a queued abort would not be seen
    // until the current turn finished on its own.
    ctx.abort();
    ctx.queue.push(msg);
    ctx.wakeup.notify();
    return;
  }
  if (msg.type === 'permission_decision') {
    const pending = ctx.pendingPermissions.get(msg.request_id);
    if (pending) {
      // A decision that reached this point has already been validated by
      // `isStdinMessage`; the only remaining values are 'allow' and 'deny'.
      pending.resolve(msg.decision);
      ctx.pendingPermissions.delete(msg.request_id);
    } else {
      ctx.stderr.write(
        `# headless: permission_decision for unknown request_id ${msg.request_id}\n`,
      );
    }
    return;
  }
  if (msg.type === 'switch_model' && ctx.queue.at(-1)?.type === 'switch_model') {
    ctx.queue.pop();
  }
  ctx.queue.push(msg);
  ctx.wakeup.notify();
}

/** The permission decisions the transport accepts. Anything else denies. */
const PERMISSION_DECISIONS = new Set<string>(['allow', 'deny', 'allow_always']);
const MAX_IPC_USER_MESSAGE_BYTES = 256 * 1024;
const MAX_IPC_MODEL_BYTES = 256;
const MAX_IPC_REQUEST_ID_BYTES = 128;
const MAX_QUEUED_USER_MESSAGES = 16;
const MAX_QUEUED_USER_MESSAGE_BYTES = 1024 * 1024;

function hasOnlyKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function hasUtf8ByteLengthAtMost(value: string, maxBytes: number): boolean {
  return Buffer.byteLength(value, 'utf8') <= maxBytes;
}

export type TransportValidation =
  | { ok: true; message: StdinMessage }
  | { ok: false; reason: string; denyRequestId?: string };

/**
 * Validate a decoded transport frame.
 *
 * A frame that does not match the protocol is rejected outright. A
 * `permission_decision` whose `decision` is missing or unrecognized is
 * *not* rejected: it is downgraded to a denial, because a malformed decision
 * must never leave the request unanswered and must never be read as an
 * approval.
 */
export function validateStdinMessage(value: unknown): TransportValidation {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, reason: 'not an object' };
  }
  const record = value as Record<string, unknown>;
  const type = record.type;
  switch (type) {
    case 'user_message': {
      if (
        !hasOnlyKeys(record, ['type', 'content']) ||
        typeof record.content !== 'string' ||
        !hasUtf8ByteLengthAtMost(record.content, MAX_IPC_USER_MESSAGE_BYTES)
      ) {
        return { ok: false, reason: 'invalid user_message fields or content length' };
      }
      return { ok: true, message: { type: 'user_message', content: record.content } };
    }
    case 'abort': {
      if (!hasOnlyKeys(record, ['type'])) {
        return { ok: false, reason: 'invalid abort fields' };
      }
      return { ok: true, message: { type: 'abort' } };
    }
    case 'switch_model': {
      if (
        !hasOnlyKeys(record, ['type', 'model']) ||
        typeof record.model !== 'string' ||
        record.model.length === 0 ||
        !hasUtf8ByteLengthAtMost(record.model, MAX_IPC_MODEL_BYTES)
      ) {
        return { ok: false, reason: 'invalid switch_model fields or model length' };
      }
      return { ok: true, message: { type: 'switch_model', model: record.model } };
    }
    case 'permission_decision': {
      const requestId = record.request_id;
      const decision = record.decision;
      if (
        typeof requestId !== 'string' ||
        requestId.length === 0 ||
        !hasUtf8ByteLengthAtMost(requestId, MAX_IPC_REQUEST_ID_BYTES)
      ) {
        return { ok: false, reason: 'permission_decision without a valid request_id' };
      }
      if (
        hasOnlyKeys(record, ['type', 'request_id', 'decision']) &&
        typeof decision === 'string' &&
        PERMISSION_DECISIONS.has(decision)
      ) {
        return {
          ok: true,
          message: {
            type: 'permission_decision',
            request_id: requestId,
            decision: decision as 'allow' | 'deny' | 'allow_always',
          },
        };
      }
      // Malformed or unknown decision: deny the request rather than leaving
      // it pending or treating it as an approval.
      return {
        ok: false,
        reason: 'invalid permission_decision fields or decision',
        denyRequestId: requestId,
      };
    }
    default:
      return { ok: false, reason: `unknown message type: ${JSON.stringify(type)}` };
  }
}

export async function runHeadless(opts: HeadlessOptions): Promise<number> {
  const stdin = opts.stdin ?? process.stdin;
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;

  // The conversation so far. With a session store the agent rebuilds the
  // history from the persisted messages on every turn, so only the new turn
  // is passed in; without one, the transport keeps the history in memory.
  const pending: Message[] = [];
  if (opts.initialPrompt && opts.initialPrompt.length > 0) {
    pending.push({ role: 'user', content: opts.initialPrompt });
  }
  const builder = new HistoryBuilder();
  /** Full in-memory history — only used when there is no session store. */
  const history: Message[] = [];

  const sessionId = opts.sessionId ?? `sess_${Date.now().toString(36)}`;

  // The headless/sidecar surface journals mutations into the same session the
  // conversation lives in, so the Desktop's undo path sees them too.
  if (opts.sessionStore) {
    attachSessionJournal(builtInFileStore(), opts.sessionStore, sessionId, opts.cwd);
  }

  const abortController = new AbortController();
  if (opts.signal) {
    if (opts.signal.aborted) abortController.abort();
    else opts.signal.addEventListener('abort', () => abortController.abort(), { once: true });
  }

  const queue: StdinMessage[] = [];
  const wakeup = new Wakeup();
  const pendingPermissions = new Map<string, PendingPermission>();
  let queuedUserMessageCount = 0;
  let queuedUserMessageBytes = 0;

  const route = (msg: StdinMessage): void => {
    if (msg.type === 'user_message') {
      const messageBytes = Buffer.byteLength(msg.content, 'utf8');
      if (
        queuedUserMessageCount >= MAX_QUEUED_USER_MESSAGES ||
        queuedUserMessageBytes + messageBytes > MAX_QUEUED_USER_MESSAGE_BYTES
      ) {
        stderr.write('# headless: pending user-message queue is full; message rejected\n');
        return;
      }
      queuedUserMessageCount += 1;
      queuedUserMessageBytes += messageBytes;
    }
    routeMessage(msg, {
      queue,
      wakeup,
      pendingPermissions,
      stderr,
      abort: () => abortController.abort(),
    });
  };

  /**
   * Handle one decoded transport frame from either transport (stdio JSON
   * lines or IPC MessagePack).
   *
   * Frames are validated before they reach the agent. A malformed
   * `permission_decision` is downgraded to a denial so the pending request
   * is answered instead of hanging, and never read as an approval.
   */
  const handleTransportValue = (value: unknown): void => {
    const result = validateStdinMessage(value);
    if (result.ok) {
      route(result.message);
      return;
    }
    stderr.write(`# headless: ignoring malformed message: ${result.reason}\n`);
    if (result.denyRequestId !== undefined) {
      const pending = pendingPermissions.get(result.denyRequestId);
      if (pending) {
        pending.resolve('deny');
        pendingPermissions.delete(result.denyRequestId);
      }
    }
  };

  // Transport: stdio (JSON lines) by default, IPC (MessagePack frames) when a
  // socket path is provided.
  const ipcAuthToken =
    opts.ipc !== undefined ? resolveIpcAuthToken(opts.env, opts.ipcAuthToken) : undefined;
  if (opts.ipc !== undefined && ipcAuthToken !== undefined) {
    // The socket path is not a secret, so the handshake is authenticated. A
    // generated token is announced on stderr so a hand-started sidecar can be
    // driven by a client that reads it.
    if (opts.ipcAuthToken === undefined && !opts.env.HELION_IPC_TOKEN) {
      stderr.write(`# headless: ipc auth token: ${ipcAuthToken}\n`);
    }
  }
  const ipcServer =
    opts.ipc !== undefined && ipcAuthToken !== undefined
      ? new IpcServer({
          path: opts.ipc,
          authToken: ipcAuthToken,
          onMessage: (value) => {
            handleTransportValue(value);
          },
          onDisconnect: () => {
            // Host closed the socket (e.g. the Tauri app quit); end the loop.
            queue.push({ type: 'abort' });
            wakeup.notify();
            abortController.abort();
          },
          onError: (err) => {
            stderr.write(`# headless: ipc error: ${err.message}\n`);
          },
        })
      : null;

  const write = (ev: AgentEvent): void => {
    if (ipcServer) ipcServer.send(ev);
    else stdout.write(`${JSON.stringify(ev)}\n`);
  };
  const ghost = createEditGhostCallbacks(builtInFileStore(), write);

  write({ type: 'session_start', session_id: sessionId, model: opts.provider.model });

  const rl =
    opts.ipc !== undefined
      ? null
      : createInterface({ input: stdin, crlfDelay: Number.POSITIVE_INFINITY });
  let stdinClosed = false;
  if (rl) {
    rl.on('line', (line) => {
      if (line.trim().length === 0) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch (err) {
        stderr.write(
          `# headless: bad json on stdin: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return;
      }
      handleTransportValue(parsed);
    });
    rl.on('close', () => {
      // EOF means no more messages are coming. Drain anything already read
      // and let the active turn finish before the sidecar exits; abort remains
      // an explicit transport message or signal.
      stdinClosed = true;
      wakeup.notify();
    });
  } else if (ipcServer) {
    ipcServer.listen().catch((err: unknown) => {
      stderr.write(
        `# headless: failed to bind ipc socket ${opts.ipc}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      abortController.abort();
    });
  }

  const acSignal = abortController.signal;
  const tools = opts.tools;

  const makeAgent = (provider: ModelProvider): Agent =>
    buildAgent({
      provider,
      tools,
      systemPrompt: opts.systemPrompt,
      ...(opts.rules ? { rules: opts.rules } : {}),
      ...(opts.repoMap ? { repoMap: opts.repoMap } : {}),
      cwd: opts.cwd,
      env: opts.env,
      abortSignal: acSignal,
      permissions: opts.permissions ?? new StaticPermissionEngine({}),
      ...(opts.sessionStore ? { sessionStore: opts.sessionStore } : {}),
      ...(opts.plan ? { plan: true } : {}),
      sessionId,
      onToolCallDelta: ghost.onToolCallDelta,
      onToolCallEnd: ghost.onToolCallEnd,
      onPermissionRequest: (request, requestId) => {
        void request;
        return new Promise<PermissionAnswer>((resolve) => {
          pendingPermissions.set(requestId, { resolve });
        });
      },
    });

  let agent: Agent | null = makeAgent(opts.provider);
  const modelError = {
    message: 'Model unavailable. Select a configured model and resend your message.',
  };

  let reason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan' =
    'completed';
  // Whether the last turn already published a terminal event. The agent
  // ends every turn with `session_end`; the transport must not publish a
  // second one for the same turn (a run has exactly one terminal event).
  let turnEnded = false;

  try {
    while (!acSignal.aborted) {
      while (queue.length > 0) {
        if (pending.length > 0 && queue[0]?.type === 'switch_model') break;
        const next = queue.shift();
        if (!next) break;
        if (next.type === 'abort') {
          abortController.abort();
          break;
        }
        if (next.type === 'switch_model') {
          let provider: ModelProvider | null | undefined;
          try {
            provider = await opts.providerFactory?.(next.model);
          } catch {
            provider = null;
          }
          agent = provider ? makeAgent(provider) : null;
          if (!agent && queue[0]?.type !== 'user_message') {
            reason = 'error';
            write({ type: 'error', error: modelError });
          }
        }
        if (next.type === 'user_message') {
          queuedUserMessageCount -= 1;
          queuedUserMessageBytes -= Buffer.byteLength(next.content, 'utf8');
          pending.push({ role: 'user', content: next.content });
        }
      }
      if (acSignal.aborted) break;
      if (pending.length === 0) {
        if (stdinClosed) break;
        await wakeup.wait(50);
        continue;
      }
      if (!agent) {
        pending.length = 0;
        reason = 'error';
        write({ type: 'error', error: modelError });
        write({ type: 'session_end', reason, error: modelError });
        turnEnded = true;
        continue;
      }
      // With a session store the agent rebuilds the history from the
      // persisted messages, so only the new turn is passed in. Without one
      // the transport keeps the history in memory and passes all of it.
      const dispatched = [...pending];
      pending.length = 0;
      const batch = opts.sessionStore ? dispatched : [...history, ...dispatched];
      turnEnded = false;
      let turnVerificationStatus: string | null = null;
      const lease = await acquireWorkspaceLeaseForTurn(opts, acSignal);
      if (!lease) {
        reason = 'aborted';
        break;
      }
      try {
        for await (const ev of agent.run(batch)) {
          // The transport owns the session-level events: it published
          // `session_start` for the session, and the agent emits one per turn
          // (its `run()` is turn-scoped). Forwarding it would reset the
          // client's per-session counters on every turn.
          if (ev.type === 'session_start') continue;
          write(ev);
          builder.push(ev);
          if (ev.type === 'verification') {
            turnVerificationStatus = ev.result.status;
          }
          if (ev.type === 'session_end') {
            reason = ev.reason;
            turnEnded = true;
            if (opts.sessionStore) {
              try {
                await opts.sessionStore.recordOutcome(
                  sessionId,
                  outcomeForTerminal(reason, turnVerificationStatus),
                );
              } catch {
                // best-effort: the label stays absent rather than wrong
              }
            }
          }
        }
      } finally {
        await lease.release();
      }
      if (!opts.sessionStore) {
        history.push(...dispatched, ...builder.drain());
      } else {
        builder.drain();
      }
    }
  } catch (err) {
    write({
      type: 'error',
      error: { message: err instanceof Error ? err.message : String(err) },
    });
    reason = 'error';
  }

  for (const pending of pendingPermissions.values()) {
    pending.resolve('deny');
  }
  pendingPermissions.clear();

  if (acSignal.aborted && reason === 'completed') reason = 'aborted';

  // Only publish a terminal event when the session did not already end one
  // (for example when it was aborted while idle, or failed before its first
  // turn). Emitting one unconditionally produced two terminal events per
  // run.
  if (!turnEnded) {
    write({ type: 'session_end', reason });
    if (opts.sessionStore) {
      try {
        await opts.sessionStore.recordOutcome(sessionId, outcomeForTerminal(reason, null));
      } catch {
        // best-effort, as above
      }
    }
  }
  rl?.close();
  await ipcServer?.close();
  ghost.reset();
  return reason === 'error' ? 1 : 0;
}

async function acquireWorkspaceLeaseForTurn(
  opts: HeadlessOptions,
  signal: AbortSignal,
): Promise<Awaited<ReturnType<typeof acquireWorkspaceLease>> | null> {
  const leaseDirectory = opts.leaseDirectory ?? workspaceLeaseDir(opts.dataDir);
  while (!signal.aborted) {
    try {
      return await acquireWorkspaceLease(opts.cwd, leaseDirectory);
    } catch (error) {
      if (!(error instanceof WorkspaceLeaseHeldError)) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }
  return null;
}

class Wakeup {
  private resolver: (() => void) | null = null;
  private fired = false;

  notify(): void {
    this.fired = true;
    if (this.resolver) {
      const r = this.resolver;
      this.resolver = null;
      r();
    }
  }

  wait(ms: number): Promise<void> {
    if (this.fired) {
      this.fired = false;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.resolver = null;
        resolve();
      }, ms);
      timer.unref();
      this.resolver = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
