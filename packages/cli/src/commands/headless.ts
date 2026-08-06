import { createInterface } from 'node:readline';
import {
  Agent,
  type AgentEvent,
  type Message,
  type ModelProvider,
  type Tool,
} from '@helion/agent-core';
import { StaticPermissionEngine } from '@helion/permissions';

export type HeadlessOptions = {
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  initialPrompt?: string;
  sessionId?: string;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  signal?: AbortSignal;
};

export type StdinMessage =
  | { type: 'user_message'; content: string }
  | { type: 'abort' }
  | { type: 'permission_decision'; request_id: string; decision: 'allow' | 'deny' };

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
  resolve: (decision: 'allow' | 'deny') => void;
};

export async function runHeadless(opts: HeadlessOptions): Promise<number> {
  const stdin = opts.stdin ?? process.stdin;
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;

  const write = (ev: AgentEvent): void => {
    stdout.write(`${JSON.stringify(ev)}\n`);
  };

  const messages: Message[] = [];
  if (opts.initialPrompt && opts.initialPrompt.length > 0) {
    messages.push({ role: 'user', content: opts.initialPrompt });
  }

  const sessionId = opts.sessionId ?? `sess_${Date.now().toString(36)}`;

  write({ type: 'session_start', session_id: sessionId, model: opts.provider.model });

  const rl = createInterface({ input: stdin, crlfDelay: Number.POSITIVE_INFINITY });
  const abortController = new AbortController();
  if (opts.signal) {
    if (opts.signal.aborted) abortController.abort();
    else opts.signal.addEventListener('abort', () => abortController.abort(), { once: true });
  }

  const queue: StdinMessage[] = [];
  const wakeup = new Wakeup();

  const pendingPermissions = new Map<string, PendingPermission>();

  rl.on('line', (line) => {
    if (line.trim().length === 0) return;
    try {
      const parsed = JSON.parse(line) as StdinMessage;
      if (parsed.type === 'permission_decision') {
        const pending = pendingPermissions.get(parsed.request_id);
        if (pending) {
          pending.resolve(parsed.decision);
          pendingPermissions.delete(parsed.request_id);
        } else {
          stderr.write(
            `# headless: permission_decision for unknown request_id ${parsed.request_id}\n`,
          );
        }
        return;
      }
      queue.push(parsed);
      wakeup.notify();
    } catch (err) {
      stderr.write(
        `# headless: bad json on stdin: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  });
  rl.on('close', () => {
    queue.push({ type: 'abort' });
    wakeup.notify();
    abortController.abort();
  });

  const acSignal = abortController.signal;
  const provider = opts.provider;
  const tools = opts.tools;

  const agent = new Agent({
    provider,
    tools,
    systemPrompt: opts.systemPrompt,
    cwd: opts.cwd,
    env: opts.env,
    abortSignal: acSignal,
    permissions: new StaticPermissionEngine({}),
    onPermissionRequest: (request, requestId) => {
      void request;
      return new Promise<'allow' | 'deny'>((resolve) => {
        pendingPermissions.set(requestId, { resolve });
      });
    },
  });

  let reason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan' =
    'completed';

  try {
    while (!acSignal.aborted) {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        if (next.type === 'abort') {
          abortController.abort();
          break;
        }
        if (next.type === 'user_message') {
          messages.push({ role: 'user', content: next.content });
        }
      }
      if (messages.length === 0) {
        await wakeup.wait(50);
        continue;
      }
      const batch = [...messages];
      messages.length = 0;
      for await (const ev of agent.run(batch)) {
        write(ev);
        if (ev.type === 'session_end') {
          reason = ev.reason;
        }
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

  write({ type: 'session_end', reason });
  rl.close();
  return reason === 'error' ? 1 : 0;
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
