#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { type ToolContext, stringifyToolResult } from '@helion/agent-core';
import { FileStore } from '@helion/fs';
import { StaticPermissionEngine } from '@helion/permissions';
import { createBuiltinTools } from '@helion/tools';
import { load } from 'js-yaml';
import { executeAuthorizedTool } from './shared/authorized-tool.js';
import { runLegacyVerifier } from './shared/shell.js';

type ScriptedAction =
  | { tool: 'read'; args: Record<string, unknown> }
  | { tool: 'write'; args: Record<string, unknown> }
  | { tool: 'edit'; args: Record<string, unknown> }
  | { tool: 'glob'; args: Record<string, unknown> }
  | { tool: 'grep'; args: Record<string, unknown> }
  | { tool: 'bash'; args: Record<string, unknown> };

type SetupFile = { path: string; content: string };

type Case = {
  id: string;
  prompt: string;
  setup?: string;
  setup_files?: SetupFile[];
  script: ScriptedAction[];
  verify?: string;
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

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const casesPath = path.resolve('evals/v1/cases.yaml');
  const raw = load(await fsp.readFile(casesPath, 'utf8')) as CasesFile;
  const quick = args.includes('--quick');
  const filter = args.find((a) => !a.startsWith('--'));
  let selected = filter ? raw.cases.filter((c) => c.id === filter) : raw.cases;
  if (quick && !filter) {
    selected = selected.slice(0, 3);
  }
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
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-'));
  try {
    if (c.setup_files) {
      for (const f of c.setup_files) {
        const abs = path.join(workdir, f.path);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, f.content, 'utf8');
      }
    }
    if (c.setup) {
      const r = await runShell(c.setup, workdir);
      if (r.exitCode !== 0) {
        return {
          status: 'fail',
          details: `setup failed (exit ${r.exitCode}): ${(r.stderr || r.stdout).slice(0, 500)}`,
          durationMs: Date.now() - start,
        };
      }
    }

    const afterSetup = await fsp.readdir(workdir, { recursive: true }).catch(() => []);
    if (process.env.HELION_EVAL_DEBUG) {
      console.warn(`[debug] workdir=${workdir}`);
      console.warn('[debug] files after setup:', afterSetup);
    }
    if (afterSetup.length === 0 && c.setup) {
      return {
        status: 'fail',
        details: `setup ran cleanly but produced no files in ${workdir}`,
        durationMs: Date.now() - start,
      };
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

    const outputs: string[] = [];
    for (const action of c.script) {
      const tool = byName.get(action.tool);
      if (!tool) {
        return {
          status: 'fail',
          details: `script error: tool "${action.tool}" not found`,
          durationMs: Date.now() - start,
        };
      }
      try {
        const out = await executeAuthorizedTool(
          tool,
          action.args,
          ctx,
          `${c.id}:${action.tool}:${outputs.length}`,
        );
        outputs.push(stringifyToolResult(out));
      } catch (err) {
        return {
          status: 'fail',
          details: `script error in ${action.tool}: ${err instanceof Error ? err.message : String(err)}`,
          durationMs: Date.now() - start,
        };
      }
    }

    const lastOutput = outputs[outputs.length - 1] ?? '';
    if (c.expect_in_output && !lastOutput.includes(c.expect_in_output)) {
      return {
        status: 'fail',
        details: `expected last tool output to contain "${c.expect_in_output}", got: ${JSON.stringify(lastOutput.slice(0, 200))}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.verify_js) {
      const r = await runLegacyVerifier(workdir, c.verify_js);
      if (r.exitCode !== 0) {
        return {
          status: 'fail',
          details: `verify_js failed (exit ${r.exitCode}): ${r.stderr.slice(0, 400) || r.stdout.slice(0, 400)}`,
          durationMs: Date.now() - start,
        };
      }
    } else if (c.verify && c.verify !== 'true') {
      const r = await runShell(c.verify, workdir);
      if (r.exitCode !== 0) {
        return {
          status: 'fail',
          details: `verify failed (exit ${r.exitCode}): ${r.stderr.slice(0, 400) || r.stdout.slice(0, 400)}`,
          durationMs: Date.now() - start,
        };
      }
    }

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

async function runShell(
  cmd: string,
  cwd: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', cmd], { cwd, windowsHide: true })
      : spawn('/bin/sh', ['-c', cmd], { cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => resolve({ exitCode: code ?? -1, stdout, stderr }));
  });
}

await main();
