import { PassThrough } from 'node:stream';
import { render } from 'ink';
import { describe, expect, it } from 'vitest';
import { welcomeOutput } from '../src/components/brand/lion-output.js';
import { WelcomePanel } from '../src/components/welcome-panel.jsx';

function terminal() {
  const input = new PassThrough();
  let raw = false;
  const stdin = new Proxy(process.stdin, {
    get(_target, key) {
      if (key === 'isTTY') return true;
      if (key === 'isRaw') return raw;
      if (key === 'setRawMode')
        return (value: boolean) => {
          raw = value;
        };
      const value = Reflect.get(input, key);
      return typeof value === 'function' ? value.bind(input) : value;
    },
  });
  const output = new PassThrough();
  const stdout = new Proxy(process.stdout, {
    get(_target, key) {
      if (key === 'isTTY') return true;
      if (key === 'columns') return 132;
      if (key === 'rows') return 34;
      const value = Reflect.get(output, key);
      return typeof value === 'function' ? value.bind(output) : value;
    },
  });
  return { input, output, stdin, stdout };
}

const env = { WT_SESSION: 'test' };

describe('Windows Terminal lion', () => {
  it('reads split replies, preserves typed input and restores raw mode', async () => {
    const { stdin, stdout, input, output } = terminal();
    const ready = welcomeOutput(stdin, stdout, env);
    expect(output.read().toString()).toBe('\x1b[16t');
    input.write('draft \x1b[6;20;');
    await new Promise((resolve) => setImmediate(resolve));
    input.write('10t🦁');
    expect(await ready).not.toBe(stdout);
    expect(stdin.isRaw).toBe(false);
    expect(input.listenerCount('readable')).toBe(0);
    expect(input.read().toString()).toBe('draft 🦁');
  });

  it.each([
    { NO_COLOR: '1' },
    { HELION_LOGO: 'text' },
    { TERM_PROGRAM: 'vscode' },
    { TMUX: '1' },
    { WT_SESSION: '' },
  ])('leaves text sessions untouched for %j', async (override) => {
    const { stdin, stdout, output } = terminal();
    expect(await welcomeOutput(stdin, stdout, { ...env, ...override })).toBe(stdout);
    expect(output.read()).toBeNull();
  });

  it('keeps the text layout when the terminal does not answer', async () => {
    const { stdin, stdout, input } = terminal();
    input.write('draft');
    expect(await welcomeOutput(stdin, stdout, env)).toBe(stdout);
    expect(input.read().toString()).toBe('draft');
    expect(stdin.isRaw).toBe(false);
  });

  it('discards unsupported cell reports without inserting them in a draft', async () => {
    const { stdin, stdout, input } = terminal();
    const ready = welcomeOutput(stdin, stdout, env);
    input.write('\x1b[6;16;8t');
    expect(await ready).toBe(stdout);
    expect(input.read()).toBeNull();
  });

  it.each([
    [26, 28, 19],
    [34, 37, 25],
  ] as const)(
    'renders the full frame at %i rows and restores the cursor',
    async (rows, width, height) => {
      const { stdin, stdout, output } = terminal();
      const graphics = await welcomeOutput(stdin, stdout, { ...env, HELION_LOGO: 'sixel' });
      const panel = (compactHeader: boolean) => (
        <WelcomePanel cwd="/work" sessionId="current" rows={rows} compactHeader={compactHeader} />
      );
      const view = render(panel(false), {
        stdin,
        stdout: graphics,
        debug: true,
        patchConsole: false,
      });
      try {
        const frame: string = output.read().toString();
        const start = `\x1b7\x1b[${height - 1}A\x1bP0;1q"1;1;${width * 10};${height * 20}`;
        const end = `\x1b\\\x1b8\x1b[${width}C`;
        expect(frame.split('\n').findIndex((line) => line.includes(start))).toBe(height);
        expect(frame).toContain(end);
        const raster = frame.split(start)[1]?.split(end)[0] ?? '';
        expect(raster.split('-')).toHaveLength(Math.ceil((height * 20) / 6));
        expect(raster).toMatch(/^[ -~]+$/);
        expect(frame).toContain('Workspace');
        expect(frame).toContain('Ask Helion');
        view.rerender(panel(true));
        expect(output.read().toString()).not.toContain('\x1bP');
      } finally {
        view.unmount();
      }
    },
  );
});
