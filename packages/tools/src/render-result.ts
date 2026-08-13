import type { ToolResult } from '@helion/agent-core';

/**
 * Renders a structured `ToolResult` into a human-facing string (UI, logs).
 * Distinct from `stringifyToolResult` (the model-facing form): image results
 * render as a placeholder marker and errors carry an `Error:` prefix.
 */
export function renderToolResult(result: ToolResult): string {
  switch (result.type) {
    case 'text':
      return result.content;
    case 'json':
      return JSON.stringify(result.data, null, 2);
    case 'image':
      return `[Image: ${result.mime_type}]`;
    case 'error':
      return `Error: ${result.message}`;
  }
}
