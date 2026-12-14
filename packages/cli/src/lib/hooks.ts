import { type Tool, type ToolResult, errorResult, stringifyToolResult } from '@helion/agent-core';
import { HookRunner } from '@helion/hooks';
import { redactSecrets } from '@helion/security';
import { loadExtensionContext } from './extensions.js';

/**
 * HookRunner wiring at the tool boundary.
 *
 * Lifecycle (documented in docs/concepts/hooks.md):
 *   - `pre-tool-call` runs before every tool execution. A non-zero exit
 *     vetoes the call: the tool never executes and the model sees an
 *     `E_HOOK_VETOED` error result.
 *   - `pre-edit` additionally runs before edit/write/rules tools, with
 *     the same veto semantics.
 *   - `post-tool-call` / `post-edit` run after execution with the tool
 *     output in `$HELION_OUTPUT`. A non-zero exit is a nonfatal warning
 *     appended to text results (the mutation already committed — the
 *     caller must not be told it failed).
 *
 * Hooks never bypass the permission engine: they run inside the tool
 * execution that permissions already authorized, in the OS sandbox, with
 * secret-shaped env vars stripped (see @helion/hooks). A hook timeout or
 * abort produces a veto for pre-hooks and a warning for post-hooks.
 */
export async function loadHookRunner(cwd: string): Promise<HookRunner> {
  const extensions = await loadExtensionContext({ cwd });
  return new HookRunner(extensions.hookConfig);
}

const EDIT_TOOLS = new Set(['edit', 'write', 'update_project_rules']);

function hookNote(result: { stdout: string; stderr: string }): string {
  const text = redactSecrets(`${result.stdout}\n${result.stderr}`).text.trim();
  return text.slice(0, 500);
}

function appendNote(result: ToolResult, note: string): ToolResult {
  if (result.type === 'text') return { type: 'text', content: `${result.content}\n${note}` };
  if (result.type === 'error') return { ...result, message: `${result.message}\n${note}` };
  // Structured/image results are left untouched; surface the note on
  // stderr so it stays visible without corrupting the payload.
  process.stderr.write(`helion: ${note}\n`);
  return result;
}

export function withHooks(tools: Tool[], runner: HookRunner, cwd: string): Tool[] {
  const hasAny =
    runner.has('pre-tool-call') ||
    runner.has('post-tool-call') ||
    runner.has('pre-edit') ||
    runner.has('post-edit');
  if (!hasAny) return tools;
  return tools.map((tool) => ({
    ...tool,
    execute: async (args, ctx) => {
      const signal = ctx.abortSignal;
      const cwdForHook = ctx.cwd || cwd;
      const pre = await runner.run(
        { type: 'pre-tool-call', tool: tool.name, args, cwd: cwdForHook },
        signal,
      );
      if (pre.exitCode !== 0) {
        return errorResult(
          `[hook pre-tool-call vetoed ${tool.name}] ${hookNote(pre)}`.trim(),
          'E_HOOK_VETOED',
        );
      }
      if (EDIT_TOOLS.has(tool.name)) {
        const preEdit = await runner.run(
          { type: 'pre-edit', tool: tool.name, args, cwd: cwdForHook },
          signal,
        );
        if (preEdit.exitCode !== 0) {
          return errorResult(
            `[hook pre-edit vetoed ${tool.name}] ${hookNote(preEdit)}`.trim(),
            'E_HOOK_VETOED',
          );
        }
      }
      const result = await tool.execute(args, ctx);
      let out = result;
      const output = stringifyToolResult(result);
      if (EDIT_TOOLS.has(tool.name)) {
        const postEdit = await runner.run(
          { type: 'post-edit', tool: tool.name, args, output, cwd: cwdForHook },
          signal,
        );
        if (postEdit.exitCode !== 0) {
          out = appendNote(
            out,
            `[hook post-edit failed (${postEdit.exitCode})] ${hookNote(postEdit)}`.trim(),
          );
        }
      }
      const post = await runner.run(
        { type: 'post-tool-call', tool: tool.name, args, output, cwd: cwdForHook },
        signal,
      );
      if (post.exitCode !== 0) {
        out = appendNote(
          out,
          `[hook post-tool-call failed (${post.exitCode})] ${hookNote(post)}`.trim(),
        );
      }
      return out;
    },
  }));
}

export async function wrapToolsWithHooks(tools: Tool[], cwd: string): Promise<Tool[]> {
  const runner = await loadHookRunner(cwd);
  return withHooks(tools, runner, cwd);
}
