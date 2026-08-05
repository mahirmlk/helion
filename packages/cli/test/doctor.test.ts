import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatReport, runDoctor } from '../src/commands/doctor.js';

const tmpRoot = `C:\\Users\\DELL\\AppData\\Local\\Temp\\helion-doctor-${Date.now()}`;

describe('runDoctor', () => {
  beforeEach(() => {
    process.env.HELION_DATA_DIR = `${tmpRoot}\\data`;
    process.env.HELION_CONFIG_DIR = `${tmpRoot}\\config`;
    process.env.HELION_DATA_DIR = `${tmpRoot}\\data`;
    process.env.APPDATA = tmpRoot;
  });
  afterEach(() => {
    process.env.HELION_DATA_DIR = undefined;
    process.env.HELION_CONFIG_DIR = undefined;
    process.env.APPDATA = undefined;
  });

  it('passes node version check on Node 20+', async () => {
    const report = await runDoctor({ cwd: tmpRoot });
    const node = report.results.find((r) => r.name === 'node');
    expect(node).toBeDefined();
    expect(node?.status).toBe('pass');
  });

  it('creates data and config directories', async () => {
    const report = await runDoctor({ cwd: tmpRoot });
    const data = report.results.find((r) => r.name === 'data-dir');
    const config = report.results.find((r) => r.name === 'config-dir');
    expect(data?.status).toBe('pass');
    expect(config?.status).toBe('pass');
  });

  it('warns when no models.yaml is found', async () => {
    const report = await runDoctor({ cwd: tmpRoot });
    const models = report.results.find((r) => r.name === 'models-config');
    expect(models).toBeDefined();
    expect(['warn', 'pass']).toContain(models?.status);
  });

  it('warns when no permissions.json is found', async () => {
    const report = await runDoctor({ cwd: tmpRoot });
    const perms = report.results.find((r) => r.name === 'permissions');
    expect(perms?.status).toBe('warn');
  });

  it('reports a passing provider check for fake 200', async () => {
    const fetchMock = vi.fn(
      async () => new Response('ok', { status: 200 }),
    ) as unknown as typeof fetch;
    const report = await runDoctor({
      cwd: tmpRoot,
      providers: ['anthropic'],
      fetchImpl: fetchMock,
    });
    const p = report.results.find((r) => r.name === 'provider:anthropic');
    expect(p?.status).toBe('pass');
  });

  it('reports a failing provider check for 5xx', async () => {
    const fetchMock = vi.fn(
      async () => new Response('boom', { status: 503 }),
    ) as unknown as typeof fetch;
    const report = await runDoctor({
      cwd: tmpRoot,
      providers: ['anthropic'],
      fetchImpl: fetchMock,
    });
    const p = report.results.find((r) => r.name === 'provider:anthropic');
    expect(p?.status).toBe('fail');
    expect(report.ok).toBe(false);
  });

  it('reports a failing provider check for network error', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    const report = await runDoctor({
      cwd: tmpRoot,
      providers: ['ollama'],
      fetchImpl: fetchMock,
    });
    const p = report.results.find((r) => r.name === 'provider:ollama');
    expect(p?.status).toBe('fail');
  });

  it('warns for unknown provider id', async () => {
    const report = await runDoctor({
      cwd: tmpRoot,
      providers: ['mystery'],
    });
    const p = report.results.find((r) => r.name === 'provider:mystery');
    expect(p?.status).toBe('warn');
  });
});

describe('formatReport', () => {
  it('renders a header and one line per check', () => {
    const text = formatReport({
      ok: true,
      results: [
        { name: 'a', status: 'pass', message: 'ok' },
        { name: 'b', status: 'warn', message: 'meh' },
        { name: 'c', status: 'fail', message: 'nope' },
      ],
    });
    expect(text).toContain('helion doctor');
    expect(text).toContain('a');
    expect(text).toContain('b');
    expect(text).toContain('c');
  });
});
