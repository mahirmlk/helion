import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import type { AgentEvent } from '@helion/agent-core';
import { SessionStore } from '@helion/sessions';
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
  loadState?: () => Promise<GatewayState[]>;
  saveState?: (states: GatewayState[]) => Promise<void>;
};

const STATE_FILE = 'gateway-state.json';
const MAX_MESSAGE_LENGTH = 4000;

export class TelegramGateway {
  private readonly transport: TelegramTransport;
  private readonly allowedUserIds: Set<number>;
  private readonly cwd: string;
  private readonly dataDir: string;
  private readonly onUserMessage: GatewayOptions['onUserMessage'];
  private readonly permissionMode: NonNullable<GatewayOptions['permissionMode']>;
  private states: Map<number, GatewayState> = new Map();
  private pendingPermissions: Map<string, PermissionPrompt> = new Map();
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
        const requestId = ev.requestId;
        const allowed = await new Promise<'allow' | 'deny'>((resolve) => {
          this.pendingPermissions.set(requestId, {
            requestId,
            tool: ev.request.kind,
            detail: JSON.stringify(ev.request),
            resolve,
          });
        });
        this.resolvePermission(requestId, allowed);
      }
    }
    if (buffer.length > 0) {
      await this.transport.sendMessage(msg.chat.id, buffer);
    }
    void accMessageId;
    void new SessionStore(this.dataDir);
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
