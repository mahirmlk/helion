import { describe, expect, it } from 'vitest';
import { InMemoryTelegramTransport, TelegramGateway, type TelegramUser } from '../src/index.js';
function user(id: number): TelegramUser {
  return { id, username: `u${id}`, firstName: `U${id}`, isBot: false };
}

describe('TelegramGateway', () => {
  it('refuses to start without allowedUserIds', () => {
    const t = new InMemoryTelegramTransport();
    expect(
      () =>
        new TelegramGateway({
          transport: t,
          allowedUserIds: [],
          cwd: '/tmp',
          onUserMessage: async function* () {},
        }),
    ).toThrow(/allowedUserIds/);
  });

  it('rejects messages from non-allowed users', async () => {
    const t = new InMemoryTelegramTransport();
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      onUserMessage: async function* () {
        yield { type: 'text_delta', delta: 'hi' };
      },
    });
    await gw.start();
    t.injectMessage({ from: user(2), chat: { id: 100, type: 'private' }, text: 'hello' });
    await new Promise((r) => setTimeout(r, 5));
    const lastMsg = t.lastSent[t.lastSent.length - 1];
    expect(lastMsg?.text).toContain('not authorized');
    await gw.stop();
  });

  it('streams an agent response back to the chat', async () => {
    const t = new InMemoryTelegramTransport();
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      onUserMessage: async function* () {
        yield { type: 'text_delta', delta: 'Hello, ' };
        yield { type: 'text_delta', delta: 'world!' };
      },
    });
    await gw.start();
    t.injectMessage({ from: user(1), chat: { id: 200, type: 'private' }, text: 'hi' });
    await new Promise((r) => setTimeout(r, 10));
    const texts = t.lastSent.map((m) => m.text).join('');
    expect(texts).toContain('Hello, world!');
    await gw.stop();
  });

  it('persists chat state across stop/start', async () => {
    const t = new InMemoryTelegramTransport();
    const dataDir = await import('node:fs/promises').then((m) =>
      m.mkdtemp(`${require('node:os').tmpdir()}/helion-tg-`),
    );
    const gw1 = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      dataDir,
      onUserMessage: async function* () {},
    });
    await gw1.start();
    t.injectMessage({ from: user(1), chat: { id: 300, type: 'private' }, text: 'first' });
    await new Promise((r) => setTimeout(r, 5));
    await gw1.stop();

    const t2 = new InMemoryTelegramTransport();
    const gw2 = new TelegramGateway({
      transport: t2,
      allowedUserIds: [1],
      cwd: '/tmp',
      dataDir,
      onUserMessage: async function* () {},
    });
    await gw2.start();
    expect(gw2.getStates()).toHaveLength(1);
    expect(gw2.getStates()[0]?.chatId).toBe(300);
    await gw2.stop();
    await import('node:fs/promises').then((m) => m.rm(dataDir, { recursive: true, force: true }));
  });

  it('ignores updates without text instead of throwing', async () => {
    const t = new InMemoryTelegramTransport();
    let calls = 0;
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      onUserMessage: async function* () {
        calls++;
        yield { type: 'text_delta', delta: 'x' };
      },
    });
    await gw.start();
    t.injectMessage({
      from: user(1),
      chat: { id: 400, type: 'private' },
      text: undefined as unknown as string,
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(0);
    expect(t.lastSent).toHaveLength(0);
    await gw.stop();
  });

  it('rate limits a per-user flood', async () => {
    const t = new InMemoryTelegramTransport();
    let calls = 0;
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      rateLimit: { maxMessages: 3, windowMs: 60_000 },
      onUserMessage: async function* () {
        calls++;
        yield { type: 'text_delta', delta: 'ok' };
      },
    });
    await gw.start();
    for (let i = 0; i < 5; i++) {
      t.injectMessage({ from: user(1), chat: { id: 500, type: 'private' }, text: `m${i}` });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(3);
    const throttled = t.lastSent.filter((m) => m.text.includes('Too many'));
    expect(throttled).toHaveLength(2);
    await gw.stop();
  });

  it('serializes messages per chat so sessions do not overlap', async () => {
    const t = new InMemoryTelegramTransport();
    let concurrent = 0;
    let peak = 0;
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      onUserMessage: async function* () {
        concurrent++;
        peak = Math.max(peak, concurrent);
        await new Promise((r) => setTimeout(r, 20));
        yield { type: 'text_delta', delta: 'done' };
        concurrent--;
      },
    });
    await gw.start();
    for (let i = 0; i < 4; i++) {
      t.injectMessage({ from: user(1), chat: { id: 550, type: 'private' }, text: `m${i}` });
    }
    await new Promise((r) => setTimeout(r, 150));
    expect(peak).toBe(1);
    expect(t.lastSent.filter((m) => m.text === 'done')).toHaveLength(4);
    await gw.stop();
  });

  it('denies an interactive permission prompt after the timeout', async () => {
    const t = new InMemoryTelegramTransport();
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      permissionMode: 'interactive',
      permissionTimeoutMs: 50,
      onUserMessage: async function* () {
        yield {
          type: 'permission_required',
          requestId: 'p1',
          request: { kind: 'file_write', path: '/x', reason: 'test' },
        };
        yield { type: 'text_delta', delta: 'done' };
      },
    });
    await gw.start();
    t.injectMessage({ from: user(1), chat: { id: 600, type: 'private' }, text: 'go' });
    await new Promise((r) => setTimeout(r, 120));
    const texts = t.lastSent.map((m) => m.text).join('|');
    expect(texts).toContain('Denied "file_write"');
    expect(texts).toContain('done');
    await gw.stop();
  });

  it('applies a tapped callback before the prompt timeout', async () => {
    const t = new InMemoryTelegramTransport();
    const gw = new TelegramGateway({
      transport: t,
      allowedUserIds: [1],
      cwd: '/tmp',
      permissionMode: 'interactive',
      permissionTimeoutMs: 10_000,
      onUserMessage: async function* () {
        yield {
          type: 'permission_required',
          requestId: 'p2',
          request: { kind: 'network', url: 'https://x', reason: 'test' },
        };
        yield { type: 'text_delta', delta: 'done' };
      },
    });
    await gw.start();
    t.injectMessage({ from: user(1), chat: { id: 700, type: 'private' }, text: 'go' });
    await new Promise((r) => setTimeout(r, 10));
    const cbId = t.injectCallback({
      from: user(1),
      chat: { id: 700, type: 'private' },
      data: 'allow:p2',
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(t.answeredCallbacks).toContain(cbId);
    const texts = t.lastSent.map((m) => m.text).join('|');
    expect(texts).toContain('done');
    expect(texts).not.toContain('Denied');
    await gw.stop();
  });
});
