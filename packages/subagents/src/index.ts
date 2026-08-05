import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { AgentOptions } from '@helion/agent-core';

export type SubagentDefinition = {
  name: string;
  description: string;
  systemPrompt?: string;
  model?: string;
  toolAllow?: string[];
  toolDeny?: string[];
};

export class SubagentRegistry {
  private readonly byName: Map<string, SubagentDefinition> = new Map();

  register(def: SubagentDefinition): void {
    this.byName.set(def.name, def);
  }

  get(name: string): SubagentDefinition | undefined {
    return this.byName.get(name);
  }

  names(): string[] {
    return Array.from(this.byName.keys());
  }

  filterTools(tools: AgentOptions['tools'], def: SubagentDefinition): AgentOptions['tools'] {
    let out = tools;
    if (def.toolAllow && def.toolAllow.length > 0) {
      const allow = new Set(def.toolAllow);
      out = out.filter((t) => allow.has(t.name));
    }
    if (def.toolDeny && def.toolDeny.length > 0) {
      const deny = new Set(def.toolDeny);
      out = out.filter((t) => !deny.has(t.name));
    }
    return out;
  }

  applyOverride(base: AgentOptions, def: SubagentDefinition): AgentOptions {
    const tools = this.filterTools(base.tools, def);
    return {
      ...base,
      tools,
      ...(def.systemPrompt !== undefined ? { systemPrompt: def.systemPrompt } : {}),
      ...(def.model !== undefined
        ? { provider: { ...base.provider, model: def.model } as AgentOptions['provider'] }
        : {}),
    };
  }
}

export async function loadSubagents(cwd: string): Promise<SubagentRegistry> {
  const registry = new SubagentRegistry();
  const candidates = [path.join(cwd, '.helion', 'agents'), path.join(cwd, 'subagents')];
  for (const dir of candidates) {
    if (!(await fileExists(dir))) continue;
    const files = await fsp.readdir(dir);
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const raw = await fsp.readFile(path.join(dir, f), 'utf8');
      try {
        const def = JSON.parse(raw) as SubagentDefinition;
        if (def.name) registry.register(def);
      } catch {
        // skip malformed file
      }
    }
  }
  return registry;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export const PARSE_AT_RE = /(?:^|\s)@([a-zA-Z0-9_-]+)/;

export function findAtInvocation(text: string): string | null {
  const m = PARSE_AT_RE.exec(text);
  return m ? (m[1] ?? null) : null;
}
