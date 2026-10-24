import type { AgentEvent, Message } from '@helion/agent-core';
import {
  type DaemonAddress,
  DaemonClient,
  type DaemonStdinLine,
  isPidAlive,
  readDaemonAddress,
  startDetached,
} from '@helion/daemon';
import { defaultDataDir } from '../lib/paths.js';

// Minimal client surface used by the bg commands so tests can inject a fake
// (or a real DaemonClient against an in-process HelionDaemon).
export type BgClient = {
  connect: () => Promise<void>;
  close: () => void;
  start: (sessionId: string, cwd: string, messages: Message[]) => Promise<unknown>;
  list: () => Promise<unknown>;
  subscribe: (sessionId: string) => Promise<unknown>;
  snapshot: (sessionId: string) => Promise<unknown>;
  send: (sessionId: string, line: DaemonStdinLine) => Promise<unknown>;
  abort: (sessionId: string) => Promise<unknown>;
  onEvent: (handler: (sessionId: string, event: AgentEvent) => void) => void;
};

export type BgRuntimeDeps = {
  ensureClient?: (dataDir: string) => Promise<BgClient>;
  genId?: () => string;
  onEvent?: (event: AgentEvent) => void;
};

export type BgStartFlags = {
  task: string;
  cwd: string;
  dataDir?: string;
};

export type BgListFlags = {
  cwd: string;
  dataDir?: string;
};

export type BgAttachFlags = {
  sessionId: string;
  cwd: string;
  dataDir?: string;
};

export type BgAbortFlags = {
  sessionId: string;
  cwd: string;
  dataDir?: string;
};

export type BgSendFlags = {
  sessionId: string;
  message: string;
  cwd: string;
  dataDir?: string;
};

export type BgSessionSummary = {
  session_id: string;
  cwd: string;
  running: boolean;
};

export type BgAttachResult = {
  messages: Message[];
  running: boolean;
};

function defaultGenId(): string {
  return `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Connect to the persistent daemon, starting it detached first if it is not
 * already running. Mirrors `runDaemonStart`'s spawn logic so `helion bg` works
 * without requiring the user to have started the daemon first.
 */
async function defaultEnsureClient(dataDir: string): Promise<BgClient> {
  const addr = await readDaemonAddress(dataDir);
  let target: DaemonAddress = addr!;
  if (!addr || !isPidAlive(addr.pid)) {
    const binPath = process.argv[1];
    if (!binPath) throw new Error('could not determine helion binary path');
    target = await startDetached({
      execPath: process.execPath,
      args: [...process.execArgv, binPath, 'daemon', 'serve', '--data-dir', dataDir],
      dataDir,
      timeoutMs: 15_000,
    });
  }
  const client = new DaemonClient({ host: target.host, port: target.port, token: target.token });
  await client.connect();
  return client;
}

/** Start a detached background task in the daemon. Returns the session id. */
export async function runBgStart(flags: BgStartFlags, deps: BgRuntimeDeps = {}): Promise<string> {
  const dataDir = flags.dataDir ?? defaultDataDir();
  const ensureClient = deps.ensureClient ?? defaultEnsureClient;
  const genId = deps.genId ?? defaultGenId;
  const client = await ensureClient(dataDir);
  try {
    const sessionId = genId();
    await client.start(sessionId, flags.cwd, [{ role: 'user', content: flags.task }]);
    return sessionId;
  } finally {
    client.close();
  }
}

/** List all sessions currently known to the daemon. */
export async function runBgList(
  flags: BgListFlags,
  deps: BgRuntimeDeps = {},
): Promise<BgSessionSummary[]> {
  const dataDir = flags.dataDir ?? defaultDataDir();
  const ensureClient = deps.ensureClient ?? defaultEnsureClient;
  const client = await ensureClient(dataDir);
  try {
    const res = (await client.list()) as { sessions: BgSessionSummary[] };
    return res.sessions ?? [];
  } finally {
    client.close();
  }
}

/**
 * Abort a background session gracefully. The daemon's abort reaches the
 * session's abort controller, so tools in flight are cancelled (the same
 * path the Desktop Stop button uses) rather than the process being killed.
 */
export async function runBgAbort(
  flags: BgAbortFlags,
  deps: BgRuntimeDeps = {},
): Promise<{ ok: boolean; running: boolean }> {
  const dataDir = flags.dataDir ?? defaultDataDir();
  const ensureClient = deps.ensureClient ?? defaultEnsureClient;
  const client = await ensureClient(dataDir);
  try {
    await client.abort(flags.sessionId);
    const snap = (await client.snapshot(flags.sessionId)) as {
      messages: Message[];
      running: boolean;
    };
    return { ok: true, running: snap.running };
  } finally {
    client.close();
  }
}

/**
 * Send a follow-up prompt to a background session that the daemon still holds
 * as an active runner. The daemon enqueues it as the next user message; the
 * session runs it on its own (use /attach to watch it work).
 */
export async function runBgSend(
  flags: BgSendFlags,
  deps: BgRuntimeDeps = {},
): Promise<{ ok: true }> {
  const dataDir = flags.dataDir ?? defaultDataDir();
  const ensureClient = deps.ensureClient ?? defaultEnsureClient;
  const client = await ensureClient(dataDir);
  try {
    await client.send(flags.sessionId, { type: 'user_message', content: flags.message });
    return { ok: true };
  } finally {
    client.close();
  }
}

/**
 * Attach to a background session: print its persisted transcript, then stream
 * live events until the session ends. When the session is already idle, the
 * stored messages are returned without waiting.
 */
export async function runBgAttach(
  flags: BgAttachFlags,
  deps: BgRuntimeDeps = {},
): Promise<BgAttachResult> {
  const dataDir = flags.dataDir ?? defaultDataDir();
  const ensureClient = deps.ensureClient ?? defaultEnsureClient;
  const client = await ensureClient(dataDir);
  const events: AgentEvent[] = [];
  let doneResolve: (() => void) | undefined;
  const done = new Promise<void>((resolve) => {
    doneResolve = resolve;
  });

  client.onEvent((_sid, ev) => {
    events.push(ev);
    deps.onEvent?.(ev);
    if (ev.type === 'session_end' || ev.type === 'error') {
      doneResolve?.();
    }
  });

  try {
    const sub = (await client.subscribe(flags.sessionId)) as { running: boolean };
    const snap = (await client.snapshot(flags.sessionId)) as {
      messages: Message[];
      running: boolean;
    };
    const running = sub.running || snap.running;
    if (!running) {
      return { messages: snap.messages ?? [], running: false };
    }
    await done;
    // The attach-time snapshot predates the run we just watched; pick up the
    // final transcript (best-effort — the daemon may already be gone).
    const fresh = await (client.snapshot(flags.sessionId) as Promise<{ messages?: Message[] }>)
      .then((s) =>
        Array.isArray(s.messages) && s.messages.length > 0 ? s.messages : (snap.messages ?? []),
      )
      .catch(() => snap.messages ?? []);
    return { messages: fresh, running: false };
  } finally {
    client.close();
  }
}
