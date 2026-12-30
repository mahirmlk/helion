import path from 'node:path';
import type { Message, ModelProvider, PermissionDecision, Tool } from '@helion/agent-core';
import { acquireWorkspaceLease } from '@helion/fs';
import { type McpEvent, McpRegistry, loadMcpConfig } from '@helion/mcp';
import { PermissionLocalStore, type StaticRuleConfig } from '@helion/permissions';
import { type SessionMetadata, SessionStore } from '@helion/sessions';
import { render } from 'ink';
import React from 'react';
import { welcomeOutput } from '../components/brand/lion-output.js';
import { builtInFileStore, loadProjectRules } from '../lib/built-in-tools.js';
import { openChatInput } from '../lib/chat-input.js';
import {
  createSessionBranch,
  currentBranch as getCurrentBranch,
  isGitRepo,
  sessionBranchName,
} from '../lib/git.js';
import { wrapToolsWithHooks } from '../lib/hooks.js';
import { splitMcpConfigByTrust } from '../lib/mcp-guard.js';
import { defaultConfigDir, ensureProjectSessionsDir, workspaceLeaseDir } from '../lib/paths.js';
import { loadRuntimePermissions } from '../lib/permissions.js';
import { attachSessionJournal } from '../lib/session-journal.js';
import { useCliStore } from '../state/store.js';
import { loadTheme, themeRegistry } from '../theme.js';
import { ChatApp } from './chat.js';
import { summarizeRegistry } from './mcp.js';

export type ChatFlags = {
  cwd: string;
  dataDir?: string;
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
  const lease = await acquireWorkspaceLease(flags.cwd, workspaceLeaseDir(flags.dataDir));
  try {
    await runChatWithLease(flags);
  } finally {
    await lease.release();
  }
}

async function runChatWithLease(flags: ChatFlags): Promise<void> {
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
  const store = new SessionStore(ensureProjectSessionsDir(flags.cwd, flags.dataDir));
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
          // No title: the store assigns defaultSessionTitle (date + short id).
          ...(originalBranch ? { originalBranch } : {}),
          ...(currentBranch ? { currentBranch } : {}),
        });
      }
    } catch {
      // persistence is best-effort here; the agent loop warns on failures
    }
  }

  // The mutation journal makes every file mutation durably recorded before
  // it commits — write, edit, and rules updates all restore from it — and
  // drops the stale retrieval index when the tree changes.
  // Getter, not the launch ID: in-app resume/new must journal under the
  // active session, never the session the process started with.
  attachSessionJournal(
    builtInFileStore(),
    store,
    () => useCliStore.getState().sessionId,
    flags.cwd,
  );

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

  // Populate the Ctrl+N model cycle at boot (it was never set, so cycling
  // always reported "only one model configured"). Best-effort: a malformed
  // config already failed fast in the entry point's provider resolution.
  try {
    const { buildModelCycle, loadModelsConfig } = await import('../lib/models-config.js');
    const loaded = await loadModelsConfig();
    useCliStore.getState().setModelCycle(buildModelCycle(loaded.config));
  } catch {
    useCliStore.getState().setModelCycle([]);
  }

  const events: McpEvent[] = [];
  const registry = new McpRegistry({
    onEvent: (ev) => {
      events.push(ev);
    },
  });
  try {
    const { config, explicit, projectTrustFingerprint, serverOrigins } = await loadMcpConfig({
      ...(flags.mcpConfigPath ? { explicitPath: flags.mcpConfigPath } : {}),
      cwd: flags.cwd,
      userConfigPath: path.join(defaultConfigDir(), 'mcp.json'),
    });
    if (Object.keys(config.servers).length > 0) {
      const approved = process.env.HELION_TRUST_PROJECT_MCP_SHA256;
      const hasProjectServers = Object.values(serverOrigins).includes('project');
      const projectTrusted =
        explicit ||
        !hasProjectServers ||
        (projectTrustFingerprint !== undefined && approved === projectTrustFingerprint);
      const { trusted, skippedProject } = splitMcpConfigByTrust(config, serverOrigins, {
        projectTrusted,
      });
      if (skippedProject.length > 0) {
        process.stderr.write(
          `helion: project MCP servers (${skippedProject.join(', ')}) are untrusted or changed; review the config and resolved server settings, then set HELION_TRUST_PROJECT_MCP_SHA256=${projectTrustFingerprint ?? '<fingerprint unavailable>'} to approve them for this workspace. Other MCP servers still start.\n`,
        );
      }
      if (Object.keys(trusted.servers).length > 0) {
        await registry.startAll(trusted);
      }
    }
    const mcpTools = await wrapToolsWithHooks(registry.tools(), flags.cwd);
    const allTools = mergeTools(flags.tools, mcpTools);
    const env = process.env as Record<string, string>;
    const rules = await loadProjectRules(flags.cwd);
    const { repoMapFor, retrieveSnippets } = await import('../lib/retrieval.js');
    const repoMap = await repoMapFor(flags.cwd);
    // The permission rules that apply to this session. A malformed config is
    // a hard error: the operator would otherwise believe their rules are in
    // force when they are not.
    let permissionRules: StaticRuleConfig = {};
    let permissionDefaultDecision: PermissionDecision | undefined;
    try {
      const loaded = await loadRuntimePermissions({
        cwd: flags.cwd,
        ...(flags.permissionsPath !== undefined ? { explicitPath: flags.permissionsPath } : {}),
      });
      permissionRules = loaded.rules;
      if (loaded.hasConfiguredDefault) permissionDefaultDecision = loaded.defaultDecision;
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
      return;
    }

    const input = openChatInput(process.stdin);
    try {
      const { waitUntilExit } = render(
        React.createElement(ChatApp, {
          initialMessages,
          provider,
          tools: allTools,
          systemPrompt: flags.systemPrompt,
          ...(rules ? { rules } : {}),
          cwd: flags.cwd,
          env,
          gitBranches,
          ...(currentBranch ? { branch: currentBranch } : {}),
          recentSessions,
          ...(flags.plan !== undefined ? { plan: flags.plan } : {}),
          ...(flags.yolo ? { yolo: true } : {}),
          permissionRules,
          permissionLocalStore: PermissionLocalStore.forProject(flags.cwd, defaultConfigDir()),
          ...(permissionDefaultDecision !== undefined ? { permissionDefaultDecision } : {}),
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
        {
          exitOnCtrlC: false,
          stdin: input.stream,
          stdout: await welcomeOutput(input.stream, process.stdout, process.env),
        },
      );

      await waitUntilExit();
    } finally {
      await input.close();
    }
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
