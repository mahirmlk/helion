import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { supportsTruecolor } from '../../lib/terminal-colors.js';
import { standard, tall } from './lion-data.js';
import { standardLion, tallLion } from './lion.js';

type Lion = typeof standardLion;
const markers = new WeakMap<NodeJS.WriteStream, Map<Lion, string>>();

export function lionMarker(stdout: NodeJS.WriteStream, lion: Lion) {
  return markers.get(stdout)?.get(lion);
}

function lionOutput(stdout: NodeJS.WriteStream): NodeJS.WriteStream {
  const frames = new Map<string, string>();
  const slots = new Map<Lion, string>();
  for (const lion of [standardLion, tallLion]) {
    slots.set(lion, randomBytes(lion.width).toString('hex').slice(0, lion.width));
  }

  function paint(frame: string) {
    for (const [lion, marker] of slots) {
      const index = frame.indexOf(marker);
      if (index < 0) continue;
      let image = frames.get(marker);
      if (!image) {
        const data = lion === tallLion ? tall : standard;
        const raster = inflateRawSync(Buffer.from(data, 'base64')).toString('ascii');
        image = `\x1b7\x1b[${lion.rows.length - 1}A\x1bP0;1q${raster}\x1b\\\x1b8\x1b[${lion.width}C`;
        frames.set(marker, image);
      }
      return frame.slice(0, index) + image + frame.slice(index + marker.length);
    }
    return frame;
  }

  const write = new Proxy(stdout.write, {
    apply(target, _receiver, args) {
      if (typeof args[0] === 'string') args[0] = paint(args[0]);
      return Reflect.apply(target, stdout, args);
    },
  });
  const output = new Proxy(stdout, {
    get(target, key) {
      if (key === 'write') return write;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  markers.set(output, slots);
  return output;
}

export async function welcomeOutput(
  stdin: NodeJS.ReadStream,
  stdout: NodeJS.WriteStream,
  env: NodeJS.ProcessEnv,
): Promise<NodeJS.WriteStream> {
  if (
    !stdin.isTTY ||
    !stdout.isTTY ||
    !supportsTruecolor(env) ||
    !env.WT_SESSION ||
    env.TMUX ||
    env.STY ||
    env.TERM_PROGRAM ||
    env.SSH_CONNECTION ||
    env.CI ||
    env.HELION_LOGO === 'text'
  )
    return stdout;
  if (env.HELION_LOGO === 'sixel') return lionOutput(stdout);

  const wasRaw = stdin.isRaw;
  let pending = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let read: (() => void) | undefined;
  try {
    stdin.setRawMode(true);
    const supported = await new Promise<boolean>((resolve) => {
      read = () => {
        const chunk = stdin.read();
        if (!chunk) return;
        pending += Buffer.from(chunk).toString('latin1');
        const start = pending.indexOf('\x1b[6;');
        if (start < 0) return;
        const reply = /^(\d+);(\d+)t/.exec(pending.slice(start + 4));
        if (!reply) return;
        pending = pending.slice(0, start) + pending.slice(start + 4 + reply[0].length);
        resolve(reply[1] === '20' && reply[2] === '10');
      };
      timer = setTimeout(() => resolve(false), 150);
      stdin.on('readable', read);
      stdout.write('\x1b[16t');
    });
    return supported ? lionOutput(stdout) : stdout;
  } catch {
    return stdout;
  } finally {
    clearTimeout(timer);
    if (read) stdin.off('readable', read);
    if (stdin.isRaw !== wasRaw) stdin.setRawMode(wasRaw);
    if (pending.length) stdin.unshift(Buffer.from(pending, 'latin1'));
  }
}
