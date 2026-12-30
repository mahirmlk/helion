import { once } from 'node:events';

export function openChatInput(
  stdin: NodeJS.ReadStream,
  windowsBun = process.platform === 'win32' && !!process.versions.bun,
) {
  if (!windowsBun || !stdin.isTTY || stdin.isRaw) {
    return { stream: stdin, close: async () => {} };
  }
  stdin.setRawMode(true);
  const stream: NodeJS.ReadStream = new Proxy(stdin, {
    get(target, key) {
      if (key === 'setRawMode') return () => stream;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return {
    stream,
    async close() {
      if (!stdin.closed) {
        const closed = once(stdin, 'close');
        stdin.pause();
        stdin.destroy();
        await closed;
      }
      stdin.setRawMode(false);
    },
  };
}
