import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MIN_CHAT_WIDTH, clampPanelWidths } from '../src/lib/layout.js';

let tmpCfg: string;
let prevConfigDir: string | undefined;

beforeEach(async () => {
  tmpCfg = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-workspaces-'));
  prevConfigDir = process.env.HELION_CONFIG_DIR;
  process.env.HELION_CONFIG_DIR = tmpCfg;
  vi.resetModules();
});

afterEach(async () => {
  if (prevConfigDir === undefined) unsetEnv('HELION_CONFIG_DIR');
  else process.env.HELION_CONFIG_DIR = prevConfigDir;
  await fsp.rm(tmpCfg, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('named workspaces', () => {
  it('starts empty and round-trips a saved layout', async () => {
    const { loadWorkspaces, saveWorkspace, loadWorkspace } = await import('../src/lib/layout.js');
    await expect(loadWorkspaces()).resolves.toEqual([]);
    const entry = await saveWorkspace('Wide', { sessionsWidth: 35, contextWidth: 25 });
    expect(entry.id).toBe('wide');
    await expect(loadWorkspace('wide')).resolves.toMatchObject({ name: 'Wide' });
    await expect(loadWorkspace('Wide')).resolves.toMatchObject({ name: 'Wide' });
    await expect(loadWorkspaces()).resolves.toHaveLength(1);
  });

  it('overwrites a workspace with the same name', async () => {
    const { saveWorkspace, loadWorkspaces } = await import('../src/lib/layout.js');
    await saveWorkspace('Focus', { sessionsWidth: 18, contextWidth: 22 });
    await saveWorkspace('Focus', { sessionsWidth: 20, contextWidth: 24 });
    const all = await loadWorkspaces();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ sessionsWidth: 20, contextWidth: 24 });
  });

  it('returns null for unknown workspaces', async () => {
    const { loadWorkspace } = await import('../src/lib/layout.js');
    await expect(loadWorkspace('nope')).resolves.toBeNull();
  });

  it('rejects empty names', async () => {
    const { saveWorkspace } = await import('../src/lib/layout.js');
    await expect(saveWorkspace('!!!', { sessionsWidth: 22, contextWidth: 30 })).rejects.toThrow();
  });
});

describe('clampPanelWidths', () => {
  const base = { sessionsWidth: 22, contextWidth: 30 };
  it('keeps widths on wide terminals', () => {
    expect(
      clampPanelWidths({ columns: 120, ...base, showSessions: true, showContext: true }),
    ).toEqual({ sessions: 22, context: 30 });
  });
  it('shrinks proportionally on narrow terminals, keeping chat room', () => {
    const out = clampPanelWidths({
      columns: 80,
      ...base,
      showSessions: true,
      showContext: true,
    });
    expect(out.sessions + out.context).toBeLessThanOrEqual(80 - MIN_CHAT_WIDTH);
    expect(out.sessions).toBeGreaterThan(0);
    expect(out.context).toBeGreaterThan(0);
  });
  it('collapses panels on very narrow terminals', () => {
    expect(
      clampPanelWidths({ columns: 40, ...base, showSessions: true, showContext: true }),
    ).toEqual({ sessions: 0, context: 0 });
  });
  it('ignores hidden panels', () => {
    expect(
      clampPanelWidths({ columns: 80, ...base, showSessions: false, showContext: true }),
    ).toEqual({ sessions: 0, context: 30 });
  });
});

/** Remove an env var (`delete` is the correct Node API here). */
function unsetEnv(name: string): void {
  delete (process.env as Record<string, string | undefined>)[name];
}
