import type { JSONSchema, Tool, ToolCall } from '@helion/agent-core';
import {
  type ToolCallParseIssue,
  hasIncompleteToolCall as nativeHasIncomplete,
  parseToolCalls as nativeParse,
  parseToolCallsWithIssues as nativeParseWithIssues,
  stripToolCalls as nativeStrip,
} from '@helion/native';

export const TOOL_CALL_OPEN = '<tool_call>';
export const TOOL_CALL_CLOSE = '</tool_call>';

export type ParsedToolCall = ToolCall & {
  rawJson: string;
};

export function parseToolCalls(text: string): ParsedToolCall[] {
  return nativeParse(text);
}

export function parseToolCallsWithIssues(text: string): {
  calls: ParsedToolCall[];
  issues: ToolCallParseIssue[];
} {
  return nativeParseWithIssues(text);
}

export function stripToolCalls(text: string): string {
  return nativeStrip(text);
}

export function hasIncompleteToolCall(text: string): boolean {
  return nativeHasIncomplete(text);
}

export function formatToolDefinitions(tools: Tool[]): string {
  if (tools.length === 0) return '';
  const lines: string[] = [
    '# Tools',
    '',
    'You have access to the following tools. To call a tool, respond with a <tool_call>...</tool_call> block.',
    '',
  ];
  for (const t of tools) {
    lines.push(`## ${t.name}`);
    lines.push('');
    lines.push(t.description);
    lines.push('');
    lines.push('Parameters (JSON Schema):');
    lines.push('```json');
    lines.push(JSON.stringify(t.parameters, null, 2));
    lines.push('```');
    lines.push('');
  }
  lines.push('## Example');
  lines.push('');
  lines.push('<tool_call>');
  lines.push(JSON.stringify({ name: tools[0]?.name, arguments: {} }, null, 2));
  lines.push('</tool_call>');
  return lines.join('\n');
}

export type ToolJsonValidationError = {
  raw: string;
  reason: string;
};

export function validateToolCall(
  tools: Tool[],
  call: ParsedToolCall,
): ToolJsonValidationError | null {
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) {
    return { raw: call.rawJson, reason: `unknown tool: ${call.name}` };
  }
  if (!validateAgainstSchema(tool.parameters, call.arguments)) {
    return { raw: call.rawJson, reason: `arguments do not match schema for ${call.name}` };
  }
  return null;
}

function validateAgainstSchema(schema: JSONSchema, value: unknown): boolean {
  if (schema.type !== 'object') return true;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  const required = schema.required ?? [];
  for (const key of required) {
    if (!(key in obj)) return false;
  }
  const props = (schema.properties ?? {}) as Record<string, { type?: string }>;
  for (const [k, v] of Object.entries(obj)) {
    const propSchema = props[k];
    if (!propSchema) {
      if (schema.additionalProperties === false) return false;
      continue;
    }
    if (!typeMatches(propSchema.type, v)) return false;
  }
  return true;
}

function typeMatches(expected: string | undefined, value: unknown): boolean {
  if (expected === undefined) return true;
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
    case 'integer':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}
