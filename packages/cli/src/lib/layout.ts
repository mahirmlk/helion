import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { defaultConfigDir } from './paths.js';

export type LayoutConfig = {
  sessionsWidth: number;
  contextWidth: number;
};

export const DEFAULT_LAYOUT: LayoutConfig = { sessionsWidth: 22, contextWidth: 30 };

export function layoutConfigPath(): string {
  return path.join(defaultConfigDir(), 'layout.json');
}

export async function loadLayout(): Promise<LayoutConfig> {
  try {
    const raw = await fsp.readFile(layoutConfigPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LayoutConfig>;
    const sessionsWidth = asWidth(parsed.sessionsWidth, DEFAULT_LAYOUT.sessionsWidth);
    const contextWidth = asWidth(parsed.contextWidth, DEFAULT_LAYOUT.contextWidth);
    return { sessionsWidth, contextWidth };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export async function saveLayout(config: LayoutConfig): Promise<void> {
  const dir = path.dirname(layoutConfigPath());
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(layoutConfigPath(), JSON.stringify(config, null, 2), 'utf-8');
}

function asWidth(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(60, Math.max(14, Math.round(value)));
}
