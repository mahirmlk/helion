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
});
