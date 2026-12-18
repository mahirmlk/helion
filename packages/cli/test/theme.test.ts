import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyTheme,
  loadTheme,
  saveTheme,
  theme,
  themeConfigPath,
  themeRegistry,
} from '../src/theme.js';

describe('theme', () => {
  let tmpDir: string;
  let originalConfigDir: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'helion-theme-'));
    originalConfigDir = process.env.HELION_CONFIG_DIR;
    process.env.HELION_CONFIG_DIR = tmpDir;
    applyTheme('helion-dark');
  });

  afterEach(() => {
    process.env.HELION_CONFIG_DIR = originalConfigDir;
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('themeConfigPath uses HELION_CONFIG_DIR', () => {
    expect(themeConfigPath()).toBe(path.join(tmpDir, 'theme.json'));
  });

  it('applyTheme switches the active theme object', () => {
    applyTheme('dracula');
    expect(themeRegistry.currentId()).toBe('dracula');
    expect(theme.brand('x')).toContain('x');
  });

  it('saveTheme persists the current theme and loadTheme restores it', async () => {
    applyTheme('nord');
    await saveTheme();

    applyTheme('helion-dark');
    await loadTheme();

    expect(themeRegistry.currentId()).toBe('nord');
  });
});
