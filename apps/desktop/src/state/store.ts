import type { Tool } from '@helion/agent-core';
import { create } from 'zustand';
import {
  grantPermission,
  isError,
  isSessionEnd,
  isTextDelta,
  isUsage,
  listSessions,
  sendUserMessage,
  startSession,
  stopSession,
  subscribeToAgentEvents,
  subscribeToFileChanges,
  switchModel,
} from './ipc.js';
import type {
  AppStore,
  ChatMessage,
  OpenFile,
  PendingPermission,
  SidebarProject,
  UsageSnapshot,
} from './types.js';

let unsubscribeEvents: (() => void) | null = null;
let unsubscribeFs: (() => void) | null = null;

function nextId(): string {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export const useAppStore = create<AppStore>((set, get) => ({
  id: null,
  model: null,
  cwd: '',
  messages: [],
  running: false,
  error: null,
  pendingPermission: null,
  lastUsage: null,
  tools: [] as Tool[],
  projects: [] as SidebarProject[],
  openFile: null,

  async startSession(cwd: string, model?: string) {
    if (get().running) return;
    set({ running: true, error: null, cwd, messages: [], pendingPermission: null });
    try {
      const info = await startSession({ cwd, ...(model ? { model } : {}) });
      set({ id: info.id, model: info.model });
      if (unsubscribeEvents) unsubscribeEvents();
      unsubscribeEvents = await subscribeToAgentEvents((ev) => {
        get().applyEvent(ev);
      });
      if (unsubscribeFs) unsubscribeFs();
      unsubscribeFs = await subscribeToFileChanges(() => {
        // File change observed; the editor pane is responsible for its own
        // reload prompt by reading the open file again.
      });
      const projects = get().projects.slice();
      const idx = projects.findIndex((p) => p.path === cwd);
      const now = Date.now();
      if (idx >= 0) {
        projects[idx] = {
          ...projects[idx]!,
          lastOpenedAt: now,
          sessionCount: projects[idx]!.sessionCount + 1,
        };
      } else {
        projects.push({
          path: cwd,
          name: basename(cwd) || cwd,
          sessionCount: 1,
          lastOpenedAt: now,
        });
      }
      projects.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
      set({ projects });
      void get().refreshSessions();
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async stopSession() {
    try {
      await stopSession();
    } catch {
      // ignore
    }
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    set({ running: false, pendingPermission: null });
  },

  async sendUserMessage(text: string) {
    const id = get().id;
    if (!id) {
      set({ error: 'no active session' });
      return;
    }
    const userMsg: ChatMessage = {
      id: nextId(),
      role: 'user',
      text,
      createdAt: Date.now(),
    };
    set({ messages: [...get().messages, userMsg], running: true, error: null });
    try {
      await sendUserMessage(id, text);
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  async resolveCurrentPermission(decision: 'allow' | 'deny') {
    const id = get().id;
    const pending = get().pendingPermission;
    if (!id || !pending) return;
    try {
      await grantPermission(id, pending.requestId, decision);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return;
    }
    set({ pendingPermission: null });
  },

  async switchToModel(model: string) {
    const id = get().id;
    if (!id) {
      set({ model });
      return;
    }
    try {
      await switchModel(id, model);
      set({ model });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setOpenFile(file: OpenFile | null) {
    set({ openFile: file });
  },

  async refreshSessions() {
    const cwd = get().cwd;
    if (!cwd) return;
    try {
      const sessions = await listSessions(cwd);
      const projects = get().projects.slice();
      const idx = projects.findIndex((p) => p.path === cwd);
      if (idx >= 0) {
        projects[idx] = { ...projects[idx]!, sessionCount: sessions.length };
        set({ projects });
      }
    } catch {
      // best effort
    }
  },

  reset() {
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    if (unsubscribeFs) {
      unsubscribeFs();
      unsubscribeFs = null;
    }
    set({
      id: null,
      model: null,
      messages: [],
      running: false,
      error: null,
      pendingPermission: null,
      lastUsage: null,
      openFile: null,
    });
  },

  applyEvent(ev) {
    if (isTextDelta(ev)) {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        const updated: ChatMessage = { ...last, text: last.text + ev.delta };
        set({ messages: [...get().messages.slice(0, -1), updated] });
      } else {
        const msg: ChatMessage = {
          id: nextId(),
          role: 'assistant',
          text: ev.delta,
          streaming: true,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, msg] });
      }
      return;
    }
    if (ev.type === 'message_start' && ev.role === 'assistant') {
      const last = get().messages[get().messages.length - 1];
      if (!last || !last.streaming) {
        const msg: ChatMessage = {
          id: nextId(),
          role: 'assistant',
          text: '',
          streaming: true,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, msg] });
      }
      return;
    }
    if (ev.type === 'message_end') {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        const updated: ChatMessage = { ...last, streaming: false };
        set({ messages: [...get().messages.slice(0, -1), updated] });
      }
      return;
    }
    if (ev.type === 'thinking_delta') {
      const last = get().messages[get().messages.length - 1];
      if (last && last.role === 'thinking' && last.streaming) {
        const updated: ChatMessage = { ...last, text: last.text + ev.delta };
        set({ messages: [...get().messages.slice(0, -1), updated] });
      } else {
        const msg: ChatMessage = {
          id: nextId(),
          role: 'thinking',
          text: ev.delta,
          streaming: true,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, msg] });
      }
      return;
    }
    if (ev.type === 'edit_ghost') {
      if (ev.ready && ev.preview) {
        const note: ChatMessage = {
          id: nextId(),
          role: 'info',
          text: `\u270e ghost: ${ev.name} — ${ev.preview.slice(0, 120)}…`,
          createdAt: Date.now(),
        };
        set({ messages: [...get().messages, note] });
      }
      return;
    }
    if (ev.type === 'tool_call_start') {
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u2699 ${ev.name}(...)`,
        toolName: ev.name,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (ev.type === 'tool_call_end') {
      const messages = get().messages.slice();
      const last = messages[messages.length - 1];
      const argsPreview = safeJsonPreview(ev.arguments, 120);
      if (last && last.role === 'info' && last.toolName === ev.name) {
        messages[messages.length - 1] = {
          ...last,
          text: `\u2699 ${ev.name}(${argsPreview})`,
        };
        set({ messages });
      } else {
        const note: ChatMessage = {
          id: nextId(),
          role: 'info',
          text: `\u2699 ${ev.name}(${argsPreview})`,
          toolName: ev.name,
          createdAt: Date.now(),
        };
        set({ messages: [...messages, note] });
      }
      return;
    }
    if (ev.type === 'tool_result') {
      const note: ChatMessage = {
        id: nextId(),
        role: ev.is_error ? 'error' : 'info',
        text: `${ev.is_error ? '\u2717' : '\u2713'} ${ev.name} (${ev.duration_ms}ms)`,
        toolName: ev.name,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (isUsage(ev)) {
      const snapshot: UsageSnapshot = {
        inputTokens: ev.input_tokens,
        outputTokens: ev.output_tokens,
        costUsd: ev.cost_usd,
      };
      set({ lastUsage: snapshot });
      return;
    }
    if (ev.type === 'compaction') {
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u21bb compacted ${ev.before_tokens} -> ${ev.after_tokens} tokens`,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (ev.type === 'plan_proposed') {
      const steps = ev.steps
        .map((s) => `\u00b7 ${s.tool}(${safeJsonPreview(s.args, 60)})`)
        .join('\n');
      const note: ChatMessage = {
        id: nextId(),
        role: 'info',
        text: `\u270e plan:\n${steps}`,
        createdAt: Date.now(),
      };
      set({ messages: [...get().messages, note] });
      return;
    }
    if (ev.type === 'permission_required') {
      const pending: PendingPermission = {
        requestId: ev.requestId,
        tool: ev.request.kind,
        detail: safeJsonPreview(ev.request, 200),
        reason: ev.request.reason,
        receivedAt: Date.now(),
      };
      const note: ChatMessage = {
        id: nextId(),
        role: 'permission',
        text: `\u26A0 ${ev.request.kind}: ${safeJsonPreview(ev.request, 200)}`,
        requestId: ev.requestId,
        createdAt: Date.now(),
      };
      set({ pendingPermission: pending, messages: [...get().messages, note] });
      return;
    }
    if (ev.type === 'permission_resolved') {
      const messages = get().messages.filter(
        (m) => !(m.role === 'permission' && m.requestId === ev.requestId),
      );
      set({ messages });
      return;
    }
    if (isSessionEnd(ev)) {
      set({ running: false });
      return;
    }
    if (isError(ev)) {
      set({ error: ev.error.message, running: false });
      return;
    }
  },
}));

function safeJsonPreview(value: unknown, max: number): string {
  try {
    const s = JSON.stringify(value);
    if (s === undefined) return String(value);
    return s.length > max ? `${s.slice(0, max - 1)}\u2026` : s;
  } catch {
    return String(value);
  }
}
