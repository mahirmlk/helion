import { Command } from 'commander';
import { printCompletion } from './lib/completion.js';
import { version } from './version.js';

export type ProgramOptions = {
  providerFactory: (
    modelHint?: string,
  ) => Promise<import('@helion/agent-core').ModelProvider | null>;
  toolsLoader: () => Promise<import('@helion/agent-core').Tool[]>;
  systemPrompt: string;
};

export function buildProgram(opts: ProgramOptions): Command {
  const program = new Command();
  program
    .name('helion')
    .description('Helion: dual-interface AI agent harness for cloud and local models')
    .version(version);

  program
    .command('chat', { isDefault: true, hidden: false })
    .description('Start an interactive session (the default: just run `helion`)')
    .option('-m, --model <model>', 'initial model to use (provider:model syntax)')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--resume <id>', 'resume a previous session by id')
    .option('--fork <id>', 'fork a new session from an existing session (git branch)')
    .option('--system <prompt>', 'override the system prompt')
    .option('--yolo', 'auto-approve all permission prompts (dangerous)')
    .option('--plan', 'start in plan mode (agent proposes tools, never executes)')
    .option('--no-git-branches', 'disable git session branches')
    .option('--mcp-config <path>', 'path to an mcp.json file (overrides project + user config)')
    .option(
      '--permissions <path>',
      'path to a permissions.json file (overrides project + user config)',
    )
    .action(async (flags) => {
      const { runChat } = await import('./commands/chat-runtime.js');
      await runChat({
        ...flags,
        // Commander camelCases --permissions -> `permissions` and
        // --mcp-config -> `mcpConfig`; the runtimes name these
        // permissionsPath/mcpConfigPath. Map explicitly: spreading the
        // raw flags silently dropped both options (found by the
        // extracted-CLI edit smoke).
        ...(flags.permissions !== undefined ? { permissionsPath: flags.permissions } : {}),
        ...(flags.mcpConfig !== undefined ? { mcpConfigPath: flags.mcpConfig } : {}),
        providerFactory: opts.providerFactory,
        tools: await opts.toolsLoader(),
        systemPrompt: flags.system ?? opts.systemPrompt,
      });
    });

  program
    .command('run')
    .description(
      'Run a single prompt non-interactively and exit; actions needing ask approval are denied',
    )
    .option(
      '-p, --prompt <text>',
      'prompt to send to the agent (required unless --headless, where the prompt arrives over the transport)',
    )
    .option('-m, --model <model>', 'initial model to use')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--system <prompt>', 'override the system prompt')
    .option(
      '--session-id <id>',
      'session id to use — also the transcript store for --headless, so the history survives a restart',
    )
    .option(
      '--persist',
      'persist conversation messages to the session store (a session id is generated if none is given)',
      false,
    )
    .option(
      '--record',
      'record all events as a JSONL replay (a session id is generated if none is given)',
      false,
    )
    .option('--plan', 'run in plan mode (agent proposes tools, never executes)')
    .option('--mcp-config <path>', 'path to an mcp.json file (overrides project + user config)')
    .option(
      '--permissions <path>',
      'path to a permissions.json file (overrides project + user config)',
    )
    .option(
      '--headless',
      'stdio mode: emit AgentEvents as JSON-lines on stdout, accept user_message JSON-lines on stdin',
      false,
    )
    .option(
      '--ipc <path>',
      'with --headless: bind a Unix domain socket / Named Pipe at <path> and speak MessagePack frames instead of stdio',
    )
    .option(
      '--stream',
      'stream output directly to the terminal buffer (bypasses React/Ink) at up to 60fps',
      false,
    )
    .action(async (flags) => {
      const { runRun, resolveRunPrompt } = await import('./commands/run-runtime.js');
      // Validate the prompt before loading tools: an invalid invocation
      // should not spin up MCP servers or other side effects.
      if (resolveRunPrompt(flags) === null) return;
      await runRun({
        ...flags,
        ...(flags.permissions !== undefined ? { permissionsPath: flags.permissions } : {}),
        ...(flags.mcpConfig !== undefined ? { mcpConfigPath: flags.mcpConfig } : {}),
        providerFactory: opts.providerFactory,
        tools: await opts.toolsLoader(),
        systemPrompt: flags.system ?? opts.systemPrompt,
      });
    });

  program
    .command('resume <id>')
    .description('Resume a previous session by id')
    .option('-m, --model <model>', 'override the model to use')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--mcp-config <path>', 'path to an mcp.json file')
    .action(async (id, flags) => {
      const { runResume } = await import('./commands/chat-runtime.js');
      await runResume({
        ...flags,
        ...(flags.mcpConfig !== undefined ? { mcpConfigPath: flags.mcpConfig } : {}),
        sessionId: id,
        providerFactory: opts.providerFactory,
        tools: await opts.toolsLoader(),
        systemPrompt: opts.systemPrompt,
      });
    });

  program
    .command('replay <id>')
    .description('Replay a recorded session step-by-step without API calls')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option(
      '--speed <n>',
      'playback speed multiplier (0 = as fast as possible)',
      (v) => Number(v),
      0,
    )
    .option('--pause-on <types>', 'pause before comma-separated event types (e.g. tool_call_start)')
    .option('--json', 'emit raw replay records as JSON lines', false)
    .action(async (id, flags) => {
      const { runReplay } = await import('./commands/replay-runtime.js');
      await runReplay({ ...flags, sessionId: id });
    });

  const sessions = program.command('sessions').description('Manage Helion sessions');

  sessions
    .command('list')
    .description('List all sessions for the current project')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option('--json', 'output as JSON', false)
    .option('-n, --limit <n>', 'limit the number of sessions', (v) => Number(v))
    .action(async (flags) => {
      const { runSessionsList } = await import('./commands/sessions-runtime.js');
      await runSessionsList(flags);
    });

  sessions
    .command('show <id>')
    .description('Print the transcript of a session')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option('--json', 'output the canonical record as JSON', false)
    .action(async (id, flags) => {
      const { runSessionsShow } = await import('./commands/sessions-runtime.js');
      await runSessionsShow({ ...flags, sessionId: id });
    });

  sessions
    .command('audit <id>')
    .description('Show and verify the security audit log for a session')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option('--json', 'output as JSON', false)
    .option('--verify', 'verify the hash chain and exit non-zero on corruption', false)
    .action(async (id, flags) => {
      const { runSessionsAudit } = await import('./commands/sessions-runtime.js');
      await runSessionsAudit({ ...flags, sessionId: id });
    });

  sessions
    .command('delete <id>')
    .description('Delete a session')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option('--json', 'output whether the session was deleted', false)
    .action(async (id, flags) => {
      const { runSessionsDelete } = await import('./commands/sessions-runtime.js');
      await runSessionsDelete({ ...flags, sessionId: id });
    });

  sessions
    .command('prune')
    .description('Delete unpinned sessions not updated within the retention window')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .option('--older-than-days <n>', 'delete sessions idle longer than this many days', '90')
    .option('--dry-run', 'report candidates without deleting', false)
    .option('--json', 'output as JSON', false)
    .action(async (flags) => {
      const { runSessionsPrune } = await import('./commands/sessions-runtime.js');
      await runSessionsPrune({ ...flags, olderThanDays: Number(flags.olderThanDays) });
    });

  sessions
    .command('pin <id>')
    .description('Pin a session so pruning never deletes it')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runSessionsPin } = await import('./commands/sessions-runtime.js');
      await runSessionsPin({ ...flags, sessionId: id });
    });

  sessions
    .command('unpin <id>')
    .description('Remove the pin from a session')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runSessionsUnpin } = await import('./commands/sessions-runtime.js');
      await runSessionsUnpin({ ...flags, sessionId: id });
    });

  sessions
    .command('merge <id>')
    .description('Squash-merge a session branch back into its original branch')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runSessionsMerge } = await import('./commands/sessions-runtime.js');
      await runSessionsMerge({ ...flags, sessionId: id });
    });

  sessions
    .command('diff <id>')
    .description('Show the diff of a session branch vs its original branch')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runSessionsDiff } = await import('./commands/sessions-runtime.js');
      await runSessionsDiff({ ...flags, sessionId: id });
    });

  sessions
    .command('keep <id>')
    .description('Keep a session branch (no-op: branch stays for manual review)')
    .option('--cwd <path>', 'working directory', process.cwd())
    .action(async (id, flags) => {
      const { runSessionsKeep } = await import('./commands/sessions-runtime.js');
      await runSessionsKeep({ ...flags, sessionId: id });
    });

  sessions
    .command('branches')
    .description('List existing helion/session-* branches')
    .option('--cwd <path>', 'working directory', process.cwd())
    .action(async (flags) => {
      const { runSessionsBranches } = await import('./commands/sessions-runtime.js');
      await runSessionsBranches(flags);
    });

  program
    .command('project-review')
    .description(
      'Print the redacted project review snapshot as JSON (for the desktop Projects pane)',
    )
    .requiredOption('--cwd <dir>', 'project directory to review')
    .action(async (opts) => {
      const { buildProjectReview } = await import('./lib/project-review.js');
      const snapshot = await buildProjectReview(opts.cwd);
      process.stdout.write(`${JSON.stringify(snapshot)}\n`);
    });

  const permissions = program
    .command('permissions')
    .description('Manage remembered project permissions');

  permissions
    .command('revoke-project')
    .description('Forget persistent permissions for the current project')
    .option('--cwd <path>', 'project directory', process.cwd())
    .option('--config-dir <path>', 'Helion configuration directory')
    .action(async (flags) => {
      const { revokeProjectPermissions } = await import('./commands/permissions-runtime.js');
      await revokeProjectPermissions(flags);
    });

  const daemon = program
    .command('daemon')
    .description('Manage the persistent Helion daemon (background agent sessions)');

  daemon
    .command('serve')
    .description('Run the daemon in the foreground')
    .option('--data-dir <path>', 'data directory')
    .action(async (flags) => {
      const { runDaemonServe } = await import('./commands/daemon-runtime.js');
      await runDaemonServe(flags, {
        providerFactory: opts.providerFactory,
        tools: await opts.toolsLoader(),
        systemPrompt: opts.systemPrompt,
      });
    });

  daemon
    .command('start')
    .description('Start the daemon as a detached background process')
    .option('--data-dir <path>', 'data directory')
    .action(async (flags) => {
      const { runDaemonStart } = await import('./commands/daemon-runtime.js');
      await runDaemonStart(flags);
    });

  daemon
    .command('stop')
    .description('Stop the daemon (graceful if reachable, otherwise kill)')
    .option('--data-dir <path>', 'data directory')
    .action(async (flags) => {
      const { runDaemonStop } = await import('./commands/daemon-runtime.js');
      await runDaemonStop(flags);
    });

  daemon
    .command('status')
    .description('Report whether the daemon is running')
    .option('--data-dir <path>', 'data directory')
    .action(async (flags) => {
      const { runDaemonStatus } = await import('./commands/daemon-runtime.js');
      await runDaemonStatus(flags);
    });

  const bg = program
    .command('bg')
    .description('Run and monitor detached background agent tasks via the daemon');

  bg.command('start <task>')
    .description('Start a background task as a detached daemon session')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (task, flags) => {
      const { runBgStart } = await import('./commands/bg-runtime.js');
      const sessionId = await runBgStart({
        task,
        cwd: flags.cwd,
        ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
      });
      process.stdout.write(
        `Background task started: helion/${sessionId}. Use 'helion bg attach ${sessionId}' to monitor.\n`,
      );
    });

  bg.command('attach <id>')
    .description('Attach to a background session and stream its events')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runBgAttach } = await import('./commands/bg-runtime.js');
      const { formatEvent } = await import('./lib/event-format.js');
      const res = await runBgAttach(
        {
          sessionId: id,
          cwd: flags.cwd,
          ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
        },
        { onEvent: (ev) => process.stdout.write(`${formatEvent(ev)}\n`) },
      );
      for (const m of res.messages) {
        if (m.role === 'user' && typeof m.content === 'string') {
          process.stdout.write(`> ${m.content}\n`);
        } else if (m.role === 'assistant' && typeof m.content === 'string') {
          process.stdout.write(`${m.content}\n`);
        }
      }
    });

  bg.command('abort <id>')
    .description('Abort a running background session gracefully (tools in flight are cancelled)')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (id, flags) => {
      const { runBgAbort } = await import('./commands/bg-runtime.js');
      const res = await runBgAbort({
        sessionId: id,
        cwd: flags.cwd,
        ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
      });
      process.stdout.write(
        res.running
          ? `abort sent to ${id}: the session is unwinding (in-flight tools are cancelled)\n`
          : `abort sent to ${id}: the session is idle\n`,
      );
    });

  bg.command('list')
    .description('List background daemon sessions')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--data-dir <path>', 'data directory')
    .action(async (flags) => {
      const { runBgList } = await import('./commands/bg-runtime.js');
      const sessions = await runBgList({
        cwd: flags.cwd,
        ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
      });
      if (sessions.length === 0) {
        process.stdout.write('no background sessions\n');
        return;
      }
      for (const s of sessions) {
        process.stdout.write(`${s.running ? '●' : '○'} ${s.session_id}  ${s.cwd}\n`);
      }
    });

  program
    .command('doctor')
    .description('Run diagnostics (provider connectivity, model probes, config)')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option(
      '--provider <id>',
      'check a specific provider (repeatable)',
      (v, prev: string[]) => {
        prev.push(v);
        return prev;
      },
      [] as string[],
    )
    .action(async (flags) => {
      const { runDoctorCli } = await import('./commands/doctor-runtime.js');
      await runDoctorCli(flags);
    });

  program
    .command('completion <shell>')
    .description('Print a shell completion script (bash, zsh, fish, powershell)')
    .action((shell: string) => {
      printCompletion(shell);
    });

  const providers = program
    .command('providers')
    .description('Manage Helion providers (list, add, remove, test)');

  providers
    .command('list')
    .description('List available providers, env-var presence, and configured custom providers')
    .action(async () => {
      const { runProvidersCli } = await import('./commands/providers.js');
      await runProvidersCli({ cmd: 'list' });
    });

  providers
    .command('add <id>')
    .description('Add a provider to models.yaml (use connect for interactive setup)')
    .option('--api-key <key>', 'API key (writes to models.yaml and .env.local)')
    .option('--base-url <url>', 'baseURL for OpenAI-compatible providers')
    .option('--model <model>', 'default model for this provider')
    .option('--tool-calling <mode>', 'tool calling mode: native|prompted|none')
    .option('--protocol <proto>', 'protocol for custom providers (openai)')
    .action(async (id: string, flags) => {
      const { runProvidersCli } = await import('./commands/providers.js');
      await runProvidersCli({
        cmd: 'add',
        id,
        ...(flags.apiKey ? { apiKey: flags.apiKey } : {}),
        ...(flags.baseUrl ? { baseURL: flags.baseUrl } : {}),
        ...(flags.model ? { model: flags.model } : {}),
        ...(flags.toolCalling ? { toolCalling: flags.toolCalling } : {}),
        ...(flags.protocol ? { protocol: flags.protocol } : {}),
      });
    });

  providers
    .command('remove <id>')
    .description('Remove a provider from models.yaml and .env.local')
    .action(async (id: string) => {
      const { runProvidersCli } = await import('./commands/providers.js');
      await runProvidersCli({ cmd: 'remove', id });
    });

  providers
    .command('test <id>')
    .description('Test connectivity to a provider')
    .action(async (id: string) => {
      const { runProvidersCli } = await import('./commands/providers.js');
      await runProvidersCli({ cmd: 'test', id });
    });

  program
    .command('connect')
    .description('First-run wizard: configure a provider interactively')
    .option('--yes', 'accept all defaults without prompting', false)
    .action(async (flags) => {
      const { runConnectInteractive } = await import('./commands/providers.js');
      await runConnectInteractive({ yes: flags.yes });
    });

  return program;
}
