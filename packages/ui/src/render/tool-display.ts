import { indent } from './format.js';

export type ToolStatus = 'running' | 'done' | 'error';

export const STATUS_ICON: Record<ToolStatus, string> = {
  running: '\u23F3',
  done: '\u2713',
  error: '\u2717',
};

export type ToolDisplayKind = 'read' | 'write' | 'shell' | 'network' | 'tool';

export const TOOL_KIND: Record<string, ToolDisplayKind> = {
  read: 'read',
  glob: 'read',
  grep: 'read',
  write: 'write',
  edit: 'write',
  bash: 'shell',
  shell: 'shell',
  network: 'network',
};

export function stringifyArgs(args: unknown): string {
  if (typeof args === 'string') return args;
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
}

export function countLines(s: string): number {
  if (s.length === 0) return 0;
  return s.split('\n').length;
}

export function previewLines(text: string, max: number, expanded: boolean): string {
  if (expanded) return indent(text, '');
  if (text.length === 0) return '';
  const lines = text.split('\n');
  if (lines.length <= max) return text;
  const visible = lines.slice(0, max);
  return visible.join('\n');
}
