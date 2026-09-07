#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  AutoApprovePermissionEngine,
  type ToolContext,
  isErrorToolResult,
  stringifyToolResult,
} from '@helion/agent-core';
import type {
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  ProviderId,
} from '@helion/agent-core';
import { FileStore } from '@helion/fs';
import { StaticPermissionEngine } from '@helion/permissions';
import { PromptedProvider } from '@helion/provider-prompted';
import { createBuiltinTools } from '@helion/tools';
import { load } from 'js-yaml';
import { runNodeScript } from '../shared/shell.js';

type SetupFile = { path: string; content: string };

type ScriptedTurn =
  | { kind: 'text'; text: string }
  | { kind: 'good_tool_call'; name: string; arguments: unknown }
  | { kind: 'malformed_tool_call'; text: string }
  | { kind: 'incomplete_tool_call'; text: string }
  | { kind: 'wrong_tool_name'; name: string }
  | { kind: 'prose_with_tool_call'; prose: string; name: string; arguments: unknown };

type Case = {
  id: string;
  prompt: string;
  setup_files?: SetupFile[];
  script: ScriptedTurn[];
  verify_js?: string;
  max_turns: number;
  expect_in_output?: string;
};

type CasesFile = {
  version: number;
  defaults: {
    max_turns: number;
    timeout_ms: number;
    permissions: { allow?: string[]; deny?: string[]; ask?: string[] };
  };
  cases: Case[];
};

class LocalModelSimulator implements ModelProvider {
  readonly id: ProviderId = 'ollama';
  readonly model: string;
  readonly capabilities = {
    toolCalling: 'none' as const,
    streaming: 'sse' as const,
    maxContextTokens: 32_000,
    supportsImages: false,
    supportsPromptCache: false,
  };
  public callCount = 0;
  constructor(
    model: string,
    private readonly script: ScriptedTurn[],
  ) {
    this.model = model;
  }

  async *complete(_req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const turn = this.script[this.callCount];
    this.callCount += 1;
    yield { type: 'message_start' };
    if (!turn) {
      yield { type: 'message_end', finish_reason: 'stop' };
      return;
    }
    if (turn.kind === 'text') {
      for (const ch of turn.text) yield { type: 'text_delta', text: ch };
    } else if (turn.kind === 'good_tool_call') {
      const text = `<tool_call>\n{"name": "${turn.name}", "arguments": ${JSON.stringify(turn.arguments)}}\n</tool_call>`;
      for (const ch of text) yield { type: 'text_delta', text: ch };
    } else if (turn.kind === 'malformed_tool_call') {
      for (const ch of turn.text) yield { type: 'text_delta', text: ch };
    } else if (turn.kind === 'incomplete_tool_call') {
      for (const ch of turn.text) yield { type: 'text_delta', text: ch };
    } else if (turn.kind === 'wrong_tool_name') {
      const text = `<tool_call>\n{"name": "${turn.name}", "arguments": {}}\n</tool_call>`;
      for (const ch of text) yield { type: 'text_delta', text: ch };
    } else if (turn.kind === 'prose_with_tool_call') {
      const text = `${turn.prose}\n<tool_call>\n{"name": "${turn.name}", "arguments": ${JSON.stringify(turn.arguments)}}\n</tool_call>`;
      for (const ch of text) yield { type: 'text_delta', text: ch };
    }
    yield { type: 'message_end', finish_reason: 'stop' };
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }

  estimateTokens(_text: string): number {
    return 0;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const casesPath = path.resolve('evals/v2/cases.yaml');
  const raw = load(await fsp.readFile(casesPath, 'utf8')) as CasesFile;
  const filter = args.find((a) => !a.startsWith('--'));
  const selected = filter ? raw.cases.filter((c) => c.id === filter) : raw.cases;
  if (selected.length === 0) {
    console.error(`No cases matched filter: ${filter}`);
    process.exit(2);
  }

  let pass = 0;
  let fail = 0;

  for (const c of selected) {
    const result = await runCase(c, raw.defaults);
    const tag = result.status === 'pass' ? 'PASS' : 'FAIL';
    console.warn(`[eval] [${tag}] ${c.id}  (${result.durationMs}ms)`);
    if (result.status === 'fail') console.warn(`        ${result.details}`);
    if (result.status === 'pass') pass += 1;
    else fail += 1;
  }

  console.warn('');
  console.warn(`[eval] ${pass}/${pass + fail} passed`);
  process.exit(fail > 0 ? 1 : 0);
}

async function runCase(
  c: Case,
  defaults: CasesFile['defaults'],
): Promise<{ status: 'pass' | 'fail'; details: string; durationMs: number }> {
  const start = Date.now();
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-v2-'));
  try {
    if (c.setup_files) {
      for (const f of c.setup_files) {
        const abs = path.join(workdir, f.path);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, f.content, 'utf8');
      }
    }

    const fs = await FileStore.create(workdir);
    const tools = createBuiltinTools({ fs });
    const byName = new Map(tools.map((t) => [t.name, t]));

    const permissions = new StaticPermissionEngine({
      allow: defaults.permissions.allow ?? [],
      deny: defaults.permissions.deny ?? [],
    });
    const ctx: ToolContext = {
      cwd: workdir,
      env: process.env as Record<string, string>,
      abortSignal: new AbortController().signal,
      permissions,
    };

    const inner = new LocalModelSimulator('simulated/qwen2.5-coder:7b', c.script);
    const provider = new PromptedProvider({ inner, maxReprompts: 3 });
    const outputs: string[] = [];
    let lastToolError: string | null = null;
    const rePromptCount = 0;

    for (let turn = 0; turn < (c.max_turns ?? 8); turn++) {
      const events = [];
      for await (const ev of provider.complete({
        model: 'simulated/qwen2.5-coder:7b',
        messages: [{ role: 'user', content: c.prompt }],
        tools,
        max_tokens: 2048,
      })) {
        events.push(ev);
        if (ev.type === 'text_delta') {
          outputs.push(ev.text);
        }
        if (ev.type === 'error') {
          lastToolError = ev.error.message;
        }
      }
      const lastEvent = events[events.length - 1];
      if (lastEvent?.type === 'message_end' && lastEvent.finish_reason === 'stop') {
        break;
      }
      if (lastEvent?.type === 'message_end' && lastEvent.finish_reason === 'tool_use') {
        const tc = events.find((e) => e.type === 'tool_call_end');
        if (!tc || tc.type !== 'tool_call_end') break;
        const tool = byName.get(tc.name);
        if (!tool) {
          lastToolError = `tool not found: ${tc.name}`;
          break;
        }
        const action = {
          kind: 'file_read' as const,
          path: String((tc.arguments as Record<string, unknown>).path ?? '.'),
        };
        const decision = await permissions.check(action);
        if (decision === 'deny') {
          lastToolError = `denied: ${tc.name}`;
          break;
        }
        try {
          const out = await tool.execute(tc.arguments, ctx);
          outputs.push(stringifyToolResult(out));
          if (isErrorToolResult(out)) lastToolError = stringifyToolResult(out);
        } catch (err) {
          lastToolError = err instanceof Error ? err.message : String(err);
          break;
        }
      } else {
        break;
      }
      if (turn > 20) {
        lastToolError = 'too many turns';
        break;
      }
    }

    const finalText = outputs.join('');
    if (c.expect_in_output && !finalText.includes(c.expect_in_output)) {
      return {
        status: 'fail',
        details: `expected output to contain "${c.expect_in_output}" but got: ${JSON.stringify(finalText.slice(0, 200))}`,
        durationMs: Date.now() - start,
      };
    }
    if (lastToolError) {
      return {
        status: 'fail',
        details: `tool error: ${lastToolError}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.verify_js) {
      const verifyFile = path.join(workdir, '.helion-verify.mjs');
      const prelude = "import fs from 'node:fs';\nimport path from 'node:path';\n";
      await fsp.writeFile(verifyFile, prelude + c.verify_js, 'utf8');
      const r = await runNodeScript(verifyFile);
      if (r.exitCode !== 0) {
        return {
          status: 'fail',
          details: `verify_js failed (exit ${r.exitCode}): ${r.stderr.slice(0, 400) || r.stdout.slice(0, 400)}`,
          durationMs: Date.now() - start,
        };
      }
    }
    void rePromptCount;
    return { status: 'pass', details: '', durationMs: Date.now() - start };
  } catch (err) {
    return {
      status: 'fail',
      details: `error: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Date.now() - start,
    };
  } finally {
    await fsp.rm(workdir, { recursive: true, force: true });
  }
}

void AutoApprovePermissionEngine;
void spawn;

await main();
