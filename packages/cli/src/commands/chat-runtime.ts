import type { Message, ModelProvider, Tool } from '@helion/agent-core';
import { type McpEvent, McpRegistry, loadMcpConfig } from '@helion/mcp';
import { type SessionMetadata, SessionStore } from '@helion/sessions';
import { render } from 'ink';
import React from 'react';
import { loadProjectRules } from '../lib/built-in-tools.js';
import {
  createSessionBranch,
  currentBranch as getCurrentBranch,
  isGitRepo,
  sessionBranchName,
} from '../lib/git.js';
import { shouldStartMcp } from '../lib/mcp-guard.js';
import { projectSessionsDir } from '../lib/paths.js';
import { useCliStore } from '../state/store.js';
import { loadTheme, themeRegistry } from '../theme.js';
import { ChatApp } from './chat.js';
import { summarizeRegistry } from './mcp.js';

export type ChatFlags = {
  cwd: string;
  model?: string;
  resume?: string;
  system?: string;
  yolo?: boolean;
  plan?: boolean;
  providerFactory: (modelHint?: string) => Promise<ModelProvider | null>;
  tools: Tool[];
  systemPrompt: string;
  sessionId?: string;
  mcpConfigPath?: string;
  fork?: string;
  gitBranches?: boolean;
};

export async function runChat(flags: ChatFlags): Promise<void> {
  await loadTheme();
  useCliStore.getState().setThemeId(themeRegistry.currentId());

  const provider = await flags.providerFactory(flags.model);
  const initialMessages: Message[] = [];
  const gitBranches = flags.gitBranches ?? true;
  let sessionId = flags.resume ?? freshId('sess');
  let originalBranch: string | undefined;
  let currentBranch: string | undefined;

  if (flags.resume || flags.fork) {
    const sourceId = flags.fork ?? flags.resume!;
    const store = new SessionStore(projectSessionsDir(flags.cwd));
    try {
      await store.init();
      const rec = await store.load(sourceId);
      if (rec) {
        sessionId = flags.fork ? freshId('sess') : rec.metadata.id;
        for (const m of rec.messages) {
          if (m.role !== 'system') initialMessages.push(m);
        }
        originalBranch = rec.metadata.originalBranch;
        currentBranch = rec.metadata.currentBranch;
      }
    } finally {
      await store.close();
    }
  }

  // Git session branches: create on new session, checkout on resume/fork.
  if (gitBranches) {
    const repo = await isGitRepo(flags.cwd);
    if (repo) {
      if (flags.fork) {
        const { forkSessionBranch } = await import('../lib/git.js');
        const forked = await forkSessionBranch(flags.cwd, flags.fork, sessionId);
        if (forked) currentBranch = forked;
      } else if (flags.resume) {
        const { checkoutSessionBranch } = await import('../lib/git.js');
        const ok = await checkoutSessionBranch(flags.cwd, flags.resume);
        if (ok) currentBranch = sessionBranchName(flags.resume);
      } else {
        const original = await getCurrentBranch(flags.cwd);
        const branch = await createSessionBranch(flags.cwd, sessionId);
        if (branch) {
          currentBranch = branch;
          originalBranch = original ?? undefined;
        }
      }
    }
  }

  // Persist the session record (needed on new/fork so resume works).
  if (!flags.resume && (currentBranch || originalBranch)) {
    const store = new SessionStore(projectSessionsDir(flags.cwd));
    try {
      await store.init();
      const existing = await store.load(sessionId);
      if (existing) {
        if (originalBranch) existing.metadata.originalBranch = originalBranch;
        if (currentBranch) existing.metadata.currentBranch = currentBranch;
        await store.save(existing);
      } else {
        await store.create({
          id: sessionId,
          cwd: flags.cwd,
          model: provider?.model ?? 'none',
          title: 'Untitled session',
          ...(originalBranch ? { originalBranch } : {}),
          ...(currentBranch ? { currentBranch } : {}),
        });
      }
    } finally {
      await store.close();
    }
  }

  let recentSessions: SessionMetadata[] = [];
  const recentStore = new SessionStore(projectSessionsDir(flags.cwd));
  try {
    recentSessions = (await recentStore.list()).slice(0, 5);
  } catch {
    recentSessions = [];
  } finally {
    await recentStore.close();
  }

  useCliStore.getState().reset({
    sessionId,
    model: provider?.model ?? 'none',
    providerId: provider?.id ?? 'none',
    cwd: flags.cwd,
  });

  const events: McpEvent[] = [];
  const registry = new McpRegistry({
    onEvent: (ev) => {
      events.push(ev);
    },
  });
  try {
    const {
      config,
      path: cfgPath,
      explicit,
    } = await loadMcpConfig({
      ...(flags.mcpConfigPath ? { explicitPath: flags.mcpConfigPath } : {}),
      cwd: flags.cwd,
    });
    if (Object.keys(config.servers).length > 0) {
      const ALLOW = process.env.HELION_ALLOW_PROJECT_MCP === '1';
      const decision = shouldStartMcp({
        configPath: cfgPath,
        explicit,
        cwd: flags.cwd,
        allowProjectMcp: ALLOW,
      });
      if (decision.action === 'start') {
        await registry.startAll(config);
      } else {
        process.stderr.write(`helion: ${decision.reason}\n`);
      }
    }
    const mcpTools = registry.tools();
    const allTools = mergeTools(flags.tools, mcpTools);
    const env = process.env as Record<string, string>;
    const rules = await loadProjectRules(flags.cwd);

    const { waitUntilExit } = render(
      React.createElement(ChatApp, {
        initialMessages,
        provider,
        tools: allTools,
        systemPrompt: flags.systemPrompt,
        ...(rules ? { rules } : {}),
        cwd: flags.cwd,
        env,
        ...(currentBranch ? { branch: currentBranch } : {}),
        recentSessions,
        ...(flags.plan !== undefined ? { plan: flags.plan } : {}),
        mcpSummariesProvider: () => summarizeRegistry(registry),
        onExit: async (reason) => {
          if (flags.yolo) return;
          if (reason === 'error' || reason === 'aborted') {
            process.exitCode = reason === 'error' ? 1 : 130;
          }
        },
      }),
    );

    await waitUntilExit();
  } finally {
    await registry.stopAll();
  }
}

export async function runResume(flags: ChatFlags): Promise<void> {
  if (flags.sessionId) {
    await runChat({ ...flags, resume: flags.sessionId });
  } else {
    await runChat(flags);
  }
}

function freshId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function mergeTools(builtin: Tool[], mcp: Tool[]): Tool[] {
  const seen = new Set<string>();
  const out: Tool[] = [];
  for (const t of builtin) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    out.push(t);
  }
  for (const t of mcp) {
    if (seen.has(t.name)) continue;
    seen.add(t.name);
    out.push(t);
  }
  return out;
}
