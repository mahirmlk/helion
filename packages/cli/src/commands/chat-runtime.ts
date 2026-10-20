import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Message, ModelProvider, Tool } from '@helion/agent-core';
import { isErrorToolResult } from '@helion/agent-core';
import { type McpEvent, McpRegistry, loadMcpConfig } from '@helion/mcp';
import type { StaticRuleConfig } from '@helion/permissions';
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
import { shouldStartMcp, stripUntrustedLocalhostOptIn } from '../lib/mcp-guard.js';
import { projectSessionsDir } from '../lib/paths.js';
import { loadRuntimePermissions } from '../lib/permissions.js';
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
  /** An explicit permissions config file (`--permissions <path>`). */
  permissionsPath?: string;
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

  // One store for the whole interactive session: resume loads, record
  // creation, journaling, and the live ChatApp all share it.
  const store = new SessionStore(projectSessionsDir(flags.cwd));
  await store.init();

  if (flags.resume || flags.fork) {
    const sourceId = flags.fork ?? flags.resume!;
    try {
      const rec = await store.load(sourceId);
      if (rec) {
        sessionId = flags.fork ? freshId('sess') : rec.metadata.id;
        for (const m of rec.messages) {
          if (m.role !== 'system') initialMessages.push(m);
        }
        originalBranch = rec.metadata.originalBranch;
        currentBranch = rec.metadata.currentBranch;
      }
    } catch {
      // corrupt/unreadable source session — start fresh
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
    try {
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
    } catch {
      // persistence is best-effort here; the agent loop warns on failures
    }
  }

  let recentSessions: SessionMetadata[] = [];
  try {
    recentSessions = (await store.list()).slice(0, 5);
  } catch {
    recentSessions = [];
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
        // A project config may not opt into loopback MCP servers.
        const trusted = stripUntrustedLocalhostOptIn(config, {
          configPath: cfgPath,
          explicit,
          cwd: flags.cwd,
        });
        await registry.startAll(trusted);
      } else {
        process.stderr.write(`helion: ${decision.reason}\n`);
      }
    }
    const mcpTools = registry.tools();
    const allTools = withFileJournal(
      mergeTools(flags.tools, mcpTools),
      store,
      sessionId,
      flags.cwd,
    );
    const env = process.env as Record<string, string>;
    const rules = await loadProjectRules(flags.cwd);
    const { repoMapFor, retrieveSnippets } = await import('../lib/retrieval.js');
    const repoMap = await repoMapFor(flags.cwd);
    // The permission rules that apply to this session. A malformed config is
    // a hard error: the operator would otherwise believe their rules are in
    // force when they are not.
    let permissionRules: StaticRuleConfig = {};
    try {
      const loaded = await loadRuntimePermissions({
        cwd: flags.cwd,
        ...(flags.permissionsPath !== undefined ? { explicitPath: flags.permissionsPath } : {}),
      });
      permissionRules = loaded.rules;
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
      return;
    }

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
        ...(flags.yolo ? { yolo: true } : {}),
        permissionRules,
        providerFactory: flags.providerFactory,
        sessionStore: store,
        ...(repoMap ? { repoMap } : {}),
        retrieveSnippets: (query: string) => retrieveSnippets(flags.cwd, query),
        mcpSummariesProvider: () => summarizeRegistry(registry),
        onExit: async (reason) => {
          if (flags.yolo) return;
          switch (reason) {
            case 'error':
              process.exitCode = 1;
              break;
            case 'aborted':
              process.exitCode = 130;
              break;
            case 'budget_exceeded':
              process.exitCode = 2;
              break;
            case 'max_steps':
              process.exitCode = 3;
              break;
            default:
              process.exitCode = 0;
          }
        },
      }),
      { exitOnCtrlC: false },
    );

    await waitUntilExit();
  } finally {
    await registry.stopAll();
    await store.close();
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

/**
 * Journal every successful `write`/`edit` so the session file-journal is
 * actually populated (undo/redo and audit depend on it). Records the
 * pre-write bytes, so `/undo` restores them. Best-effort: journal failures
 * never fail the tool call.
 */
function withFileJournal(
  tools: Tool[],
  store: SessionStore,
  sessionId: string,
  cwd: string,
): Tool[] {
  return tools.map((t) => {
    if (t.name !== 'write' && t.name !== 'edit') return t;
    const inner = t.execute;
    return {
      ...t,
      execute: async (args, ctx) => {
        const p = (args as { path?: unknown } | null)?.path;
        let prev: string | null = null;
        if (typeof p === 'string') {
          try {
            prev = await fsp.readFile(path.resolve(cwd, p), 'utf8');
          } catch {
            prev = null;
          }
        }
        const result = await inner(args, ctx);
        if (!isErrorToolResult(result) && typeof p === 'string') {
          void store
            .appendFileSnapshot(sessionId, { path: p, content: prev ?? '' })
            .catch(() => {});
        }
        return result;
      },
    };
  });
}
