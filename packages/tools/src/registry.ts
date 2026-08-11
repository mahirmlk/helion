import type { JSONSchema, Tool, ToolContext, ToolResult } from '@helion/agent-core';
import Ajv from 'ajv';

export type RegisteredTool = Tool & {
  tags?: ReadonlyArray<string>;
};

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly ajv: Ajv;

  constructor() {
    this.ajv = new Ajv({ allErrors: true, strict: false });
  }

  register(tool: RegisteredTool): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  registerAll(tools: RegisteredTool[]): this {
    for (const t of tools) this.register(t);
    return this;
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  list(): RegisteredTool[] {
    return Array.from(this.tools.values());
  }

  names(): string[] {
    return Array.from(this.tools.keys());
  }

  byTag(tag: string): RegisteredTool[] {
    return this.list().filter((t) => t.tags?.includes(tag));
  }

  async execute(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new ToolNotFoundError(name);
    }
    const validate = this.ajv.compile(tool.parameters as object);
    if (!validate(args)) {
      const detail = this.ajv.errorsText(validate.errors);
      throw new ToolValidationError(name, detail);
    }
    return tool.execute(args, ctx);
  }
}

export class ToolNotFoundError extends Error {
  constructor(name: string) {
    super(`Tool not found: ${name}`);
    this.name = 'ToolNotFoundError';
  }
}

export class ToolValidationError extends Error {
  constructor(
    public readonly toolName: string,
    public readonly detail: string,
  ) {
    super(`Invalid arguments for ${toolName}: ${detail}`);
    this.name = 'ToolValidationError';
  }
}

export type { JSONSchema };
export type { Tool, ToolContext, ToolResult };
