import {
  Agent,
  type AgentRules,
  type Message,
  type PermissionAction,
  type Tool,
} from '@helion/agent-core';
import { StaticPermissionEngine } from '@helion/permissions';
import { useEffect, useRef, useState } from 'react';
import { resolvePermissionViaUI } from '../components/permission-bridge.js';
import { builtInFileStore } from '../lib/built-in-tools.js';
import { createEditGhostCallbacks } from '../lib/edit-ghost.js';
import { useCliStore } from '../state/store.js';

export type RunAgentOptions = {
  provider: import('@helion/agent-core').ModelProvider | null;
  tools: Tool[];
  systemPrompt: string;
  /** Project rules / episodic memory, with their origin and trust level. */
  rules?: AgentRules;
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal?: AbortSignal;
};

export type AgentController = {
  isRunning: boolean;
  error: string | null;
  start: (messages: Message[]) => Promise<void>;
  abort: () => void;
  switchProvider: (provider: import('@helion/agent-core').ModelProvider) => void;
  currentProvider: import('@helion/agent-core').ModelProvider | null;
};

export function useAgent(options: RunAgentOptions): AgentController {
  const [error, setError] = useState<string | null>(null);
  const providerRef = useRef(options.provider);
  const abortRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);
  const isRunning = useCliStore((s) => s.running);
  const setRunning = useCliStore((s) => s.setRunning);
  const applyEvent = useCliStore((s) => s.applyEvent);

  useEffect(() => {
    providerRef.current = options.provider;
  }, [options.provider]);

  const start = async (initialMessages: Message[]) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setError(null);
    useCliStore.setState({ lastVerificationStatus: null });
    setRunning(true);
    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;
    for (const m of initialMessages) {
      if (m.role === 'user') useCliStore.getState().appendHistory(m);
    }

    if (!providerRef.current) {
      if (initialMessages.length > 0) {
        const msg =
          'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.';
        setError(msg);
        applyEvent({ type: 'error', error: { message: msg } });
      }
      runningRef.current = false;
      setRunning(false);
      return;
    }

    const ghost = createEditGhostCallbacks(builtInFileStore(), applyEvent);
    const agent = new Agent({
      provider: providerRef.current,
      tools: options.tools,
      systemPrompt: options.systemPrompt,
      ...(options.rules ? { rules: options.rules } : {}),
      cwd: options.cwd,
      env: options.env,
      abortSignal: signal,
      permissions: new StaticPermissionEngine({}),
      onPermissionRequest: (request: PermissionAction) => resolvePermissionViaUI(request),
      onToolCallDelta: ghost.onToolCallDelta,
      onToolCallEnd: ghost.onToolCallEnd,
    });

    try {
      for await (const event of agent.run(initialMessages)) {
        applyEvent(event);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      applyEvent({ type: 'error', error: { message: msg } });
    } finally {
      ghost.reset();
      runningRef.current = false;
      setRunning(false);
    }
  };

  const abort = () => {
    if (abortRef.current) abortRef.current.abort();
  };

  const switchProvider = (next: import('@helion/agent-core').ModelProvider) => {
    providerRef.current = next;
  };

  return {
    isRunning,
    error,
    start,
    abort,
    switchProvider,
    currentProvider: providerRef.current,
  };
}
