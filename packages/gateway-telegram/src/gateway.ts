import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import type { AgentEvent } from '@helion/agent-core';
import type {
  TelegramCallbackQuery,
  TelegramMessage,
  TelegramTransport,
  TelegramUser,
} from './adapter.js';

export type GatewayState = {
  chatId: number;
  userId: number;
  sessionId: string;
  cwd: string;
  createdAt: number;
};

export type PermissionPrompt = {
  requestId: string;
  tool: string;
  detail: string;
  resolve: (decision: 'allow' | 'deny') => void;
};

export type GatewayOptions = {
  transport: TelegramTransport;
  allowedUserIds: number[];
  cwd: string;
  dataDir?: string;
  onUserMessage: (
    user: TelegramUser,
    text: string,
    chatId: number,
  ) => Promise<AsyncIterable<AgentEvent>>;
  permissionMode?: 'yolo' | 'deny' | 'interactive';
  /** How long an interactive permission prompt waits before it is denied by default. */
  permissionTimeoutMs?: number;
  /** Per-user sliding-window rate limit. Defaults to 30 messages per minute. */
  rateLimit?: { maxMessages: number; windowMs: number };
  loadState?: () => Promise<GatewayState[]>;
  saveState?: (states: GatewayState[]) => Promise<void>;
};

const STATE_FILE = 'gateway-state.json';
const MAX_MESSAGE_LENGTH = 4000;
const DEFAULT_PERMISSION_TIMEOUT_MS = 60_000;
const DEFAULT_RATE_LIMIT = { maxMessages: 30, windowMs: 60_000 };

export class TelegramGateway {
  private readonly transport: TelegramTransport;
  private readonly allowedUserIds: Set<number>;
  private readonly cwd: string;
  private readonly dataDir: string;
  private readonly onUserMessage: GatewayOptions['onUserMessage'];
  private readonly permissionMode: NonNullable<GatewayOptions['permissionMode']>;
  private readonly permissionTimeoutMs: number;
  private readonly rateLimit: { maxMessages: number; windowMs: number };
  private states: Map<number, GatewayState> = new Map();
  private pendingPermissions: Map<string, PermissionPrompt> = new Map();
  private userMessageTimes: Map<number, number[]> = new Map();
  private chatQueues: Map<number, Promise<void>> = new Map();
  private started = false;

  constructor(opts: GatewayOptions) {
    this.transport = opts.transport;
    this.allowedUserIds = new Set(opts.allowedUserIds);
    if (this.allowedUserIds.size === 0) {
      throw new Error('TelegramGateway: allowedUserIds is required and must not be empty');
    }
    this.cwd = opts.cwd;
    this.dataDir = opts.dataDir ?? path.join(os.homedir(), '.local', 'share', 'helion', 'gateway');
    this.onUserMessage = opts.onUserMessage;
    this.permissionMode = opts.permissionMode ?? 'deny';
    this.permissionTimeoutMs = opts.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
    this.rateLimit = opts.rateLimit ?? DEFAULT_RATE_LIMIT;
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.transport.start();
    this.states = await this.loadStates();
    this.transport.onMessage((msg) => {
      void this.handleMessage(msg);
    });
    this.transport.onCallback((cb) => {
      void this.handleCallback(cb);
    });
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    await this.transport.stop();
    await this.saveStates(Array.from(this.states.values()));
    this.started = false;
  }

  getStates(): GatewayState[] {
    return Array.from(this.states.values());
  }

  resolvePermission(requestId: string, decision: 'allow' | 'deny'): boolean {
    const p = this.pendingPermissions.get(requestId);
    if (!p) return false;
    p.resolve(decision);
    this.pendingPermissions.delete(requestId);
    return true;
  }

  private async handleMessage(msg: TelegramMessage): Promise<void> {
    if (!this.allowedUserIds.has(msg.from.id)) {
      await this.transport.sendMessage(msg.chat.id, 'You are not authorized to use this bot.');
      return;
    }
    // Telegram updates without text (stickers, photos, voice notes) are ignored.
    if (typeof msg.text !== 'string' || msg.text.length === 0) return;

    if (this.rateLimited(msg.from.id)) {
      await this.transport.sendMessage(msg.chat.id, 'Too many requests. Please slow down.');
      return;
    }

    // Serialize per chat so a flood cannot create concurrent sessions.
    const prev = this.chatQueues.get(msg.chat.id) ?? Promise.resolve();
    const run = prev.then(
      () => this.processMessage(msg),
      () => this.processMessage(msg),
    );
    this.chatQueues.set(msg.chat.id, run);
    try {
      await run;
    } finally {
      if (this.chatQueues.get(msg.chat.id) === run) this.chatQueues.delete(msg.chat.id);
    }
  }

  private async processMessage(msg: TelegramMessage): Promise<void> {
    if (msg.text.startsWith('/start')) {
      await this.transport.sendMessage(
        msg.chat.id,
        'Helion is ready. Send any message to start a session.',
      );
      return;
    }

    let state = this.states.get(msg.chat.id);
    if (!state) {
      state = {
        chatId: msg.chat.id,
        userId: msg.from.id,
        sessionId: `tg_${msg.chat.id}_${Date.now().toString(36)}`,
        cwd: this.cwd,
        createdAt: Date.now(),
      };
      this.states.set(msg.chat.id, state);
    }

    const events = await this.onUserMessage(msg.from, msg.text, msg.chat.id);
    let accMessageId: number | null = null;
    let buffer = '';
    for await (const ev of events) {
      if (ev.type === 'text_delta') {
        buffer += ev.delta;
        if (buffer.length >= MAX_MESSAGE_LENGTH) {
          accMessageId = await this.transport.sendMessage(msg.chat.id, buffer);
          buffer = '';
        }
      } else if (ev.type === 'permission_required' && this.permissionMode === 'interactive') {
        await this.waitForPermission(
          { requestId: ev.requestId, kind: ev.request.kind },
          msg.chat.id,
        );
      }
    }
    if (buffer.length > 0) {
      await this.transport.sendMessage(msg.chat.id, buffer);
    }
    void accMessageId;
  }

  /**
   * Resolves an interactive permission prompt. If the user never taps a button,
   * the prompt is denied by default after `permissionTimeoutMs`.
   */
  private waitForPermission(
    req: { requestId: string; kind: string },
    chatId: number,
  ): Promise<'allow' | 'deny'> {
    return new Promise<'allow' | 'deny'>((resolve) => {
      const timerBox: { timer?: ReturnType<typeof setTimeout> } = {};
      const prompt: PermissionPrompt = {
        requestId: req.requestId,
        tool: req.kind,
        detail: req.kind,
        resolve: (decision) => {
          if (timerBox.timer) clearTimeout(timerBox.timer);
          resolve(decision);
        },
      };
      this.pendingPermissions.set(req.requestId, prompt);
      timerBox.timer = setTimeout(() => {
        if (this.pendingPermissions.get(req.requestId) === prompt) {
          this.pendingPermissions.delete(req.requestId);
          prompt.resolve('deny');
          void this.transport.sendMessage(
            chatId,
            `Denied "${req.kind}" — no response within ${Math.round(this.permissionTimeoutMs / 1000)}s.`,
          );
        }
      }, this.permissionTimeoutMs);
      timerBox.timer.unref?.();
    });
  }

  private rateLimited(userId: number): boolean {
    const now = Date.now();
    const recent = (this.userMessageTimes.get(userId) ?? []).filter(
      (t) => now - t < this.rateLimit.windowMs,
    );
    if (recent.length >= this.rateLimit.maxMessages) {
      this.userMessageTimes.set(userId, recent);
      return true;
    }
    recent.push(now);
    this.userMessageTimes.set(userId, recent);
    return false;
  }

  private async handleCallback(cb: TelegramCallbackQuery): Promise<void> {
    if (!this.allowedUserIds.has(cb.from.id)) return;
    const [action, requestId] = cb.data.split(':', 2);
    if (!action || !requestId) return;
    const decision: 'allow' | 'deny' = action === 'allow' ? 'allow' : 'deny';
    const ok = this.resolvePermission(requestId, decision);
    await this.transport.answerCallback(cb.id, ok ? 'allowed' : 'denied');
  }

  private async loadStates(): Promise<Map<number, GatewayState>> {
    const file = path.join(this.dataDir, STATE_FILE);
    try {
      const raw = await fsp.readFile(file, 'utf8');
      const arr = JSON.parse(raw) as GatewayState[];
      return new Map(arr.map((s) => [s.chatId, s]));
    } catch {
      return new Map();
    }
  }

  private async saveStates(states: GatewayState[]): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });
    const file = path.join(this.dataDir, STATE_FILE);
    await fsp.writeFile(file, JSON.stringify(states, null, 2), { mode: 0o600 });
    if (process.platform !== 'win32') {
      await fsp.chmod(file, 0o600);
    }
  }
}
