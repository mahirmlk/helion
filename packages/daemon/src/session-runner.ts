import {
  type AgentEvent,
  AskAllPermissionEngine,
  type Message,
  type ModelProvider,
  type Tool,
} from '@helion/agent-core';
import { buildAgent } from '@helion/context';
import { type FileStore, type WorkspaceLease, acquireWorkspaceLease } from '@helion/fs';
import { SessionMutationJournal, SessionStore } from '@helion/sessions';
import type { DaemonStdinLine } from './protocol.js';
import { messageOf } from './protocol.js';

export type RunnerDeps = {
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  sessionId: string;
  sessionDir: string;
  leaseDirectory: string;
  /**
   * The FileStore the built-in tools capture. The runner attaches its own
   * session's mutation journal around each run, so daemon sessions journal
   * into their own session log. Only one run mutates at a time — the
   * single-writer rule the surfaces already observe.
   */
  fileStore?: FileStore;
  onEvent: (event: AgentEvent) => void;
};

export type SessionSnapshot = {
  messages: Message[];
  running: boolean;
};

/**
 * Owns the agent loop for one session. The run loop lives here, not in the
 * client, so a disconnected client never kills an in-flight run: the daemon
 * keeps the session alive and new clients can subscribe to its events.
 */
export class SessionRunner {
  private readonly store: SessionStore;
  private readonly queue: DaemonStdinLine[] = [];
  private readonly wakeup = new Wakeup();
  private readonly pendingPermissions = new Map<string, (decision: 'allow' | 'deny') => void>();
  private abort: AbortController | null = null;
  private stopped = false;
  private running = false;
  private loopPromise: Promise<void> | null = null;

  constructor(private readonly deps: RunnerDeps) {
    this.store = new SessionStore(deps.sessionDir);
  }

  get cwd(): string {
    return this.deps.cwd;
  }

  isRunning(): boolean {
    return this.running;
  }

  enqueue(line: DaemonStdinLine): void {
    if (line.type === 'permission_decision') {
      const resolve = this.pendingPermissions.get(line.request_id);
      if (resolve) {
        this.pendingPermissions.delete(line.request_id);
        resolve(line.decision);
      }
      return;
    }
    this.queue.push(line);
    this.wakeup.notify();
  }

  abortRun(): void {
    if (this.abort) this.abort.abort();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = (async () => {
      try {
        await this.loop();
      } catch (err) {
        const message = messageOf(err);
        this.deps.onEvent({ type: 'error', error: { message } });
        // The run failed before it could end. A consumer waiting for the end
        // of a run must not be left waiting.
        this.deps.onEvent({ type: 'session_end', reason: 'error', message });
      } finally {
        this.running = false;
      }
    })();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.abort) this.abort.abort();
    this.wakeup.notify();
    await this.loopPromise;
    await this.store.close();
  }

  async snapshot(): Promise<SessionSnapshot> {
    const rec = await this.store.load(this.deps.sessionId);
    return { messages: rec?.messages ?? [], running: this.running };
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      const batch: Message[] = [];
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next) break;
        if (next.type === 'user_message') {
          batch.push({ role: 'user', content: next.content });
        }
      }
      if (batch.length === 0) {
        if (this.stopped) break;
        await this.wakeup.wait(100);
        continue;
      }

      let lease: WorkspaceLease;
      try {
        lease = await acquireWorkspaceLease(this.deps.cwd, this.deps.leaseDirectory);
      } catch (err) {
        const message = messageOf(err);
        this.deps.onEvent({ type: 'error', error: { message } });
        this.deps.onEvent({ type: 'session_end', reason: 'error', message });
        continue;
      }

      try {
        this.abort = new AbortController();
        // Journal this session's mutations while the run is live. The slot is
        // per-process; the single-writer rule keeps two runs from interleaving
        // their mutations, and with it their journal records.
        if (this.deps.fileStore) {
          this.deps.fileStore.setMutationJournal(
            new SessionMutationJournal(this.store, this.deps.sessionId),
          );
        }
        const agent = buildAgent({
          provider: this.deps.provider,
          tools: this.deps.tools,
          systemPrompt: this.deps.systemPrompt,
          cwd: this.deps.cwd,
          env: this.deps.env,
          sessionStore: this.store,
          sessionId: this.deps.sessionId,
          abortSignal: this.abort.signal,
          permissions: new AskAllPermissionEngine(),
          onPermissionRequest: (request, requestId) => {
            void request;
            return new Promise<'allow' | 'deny'>((resolve) => {
              this.pendingPermissions.set(requestId, resolve);
            });
          },
        });

        // Every run ends with exactly one terminal event. The agent provides
        // it; if the run fails or ends without one, it is provided here — a
        // consumer waiting for the end of a run must never be left waiting.
        let terminalSeen = false;
        try {
          for await (const ev of agent.run(batch)) {
            if (ev.type === 'session_end') terminalSeen = true;
            this.deps.onEvent(ev);
          }
        } catch (err) {
          const message = messageOf(err);
          this.deps.onEvent({ type: 'error', error: { message } });
          // Only if the run did not already end. A throw can land after the
          // agent's terminal event, and a second one would break the
          // one-terminal-event contract.
          if (!terminalSeen) {
            this.deps.onEvent({ type: 'session_end', reason: 'error', message });
            terminalSeen = true;
          }
        }
        if (!terminalSeen) {
          this.deps.onEvent({ type: 'session_end', reason: 'completed' });
        }

        for (const resolve of [...this.pendingPermissions.values()]) resolve('deny');
        this.pendingPermissions.clear();
        this.abort = null;
      } finally {
        this.abort?.abort();
        this.abort = null;
        await lease.release();
      }
    }
  }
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
