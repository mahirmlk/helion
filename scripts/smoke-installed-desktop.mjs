import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyNative } from './lib/native-target.mjs';

const directory = resolve(process.argv[2]);
const binary = (name) => join(directory, process.platform === 'win32' ? `${name}.exe` : name);
const desktop = binary('helion-desktop');
for (const file of [desktop, binary('helion'), binary('helion-sandbox')]) verifyNative(file);
if (process.platform !== 'win32') {
  for (const script of ['smoke-sidecar.mjs', 'smoke-cli-edit.mjs']) {
    execFileSync(process.execPath, [join(import.meta.dirname, script), binary('helion')], {
      stdio: 'inherit',
      timeout: 120000,
    });
  }
}
const app = spawn(desktop, [], {
  cwd: process.env.RUNNER_TEMP,
  windowsHide: true,
  stdio: 'inherit',
});
await once(app, 'spawn');
const exit = once(app, 'exit');
try {
  const earlyExit = await Promise.race([exit, delay(8000)]);
  if (earlyExit) throw new Error(`Desktop exited during launch: ${earlyExit}`);
  process.stdout.write('Installed desktop process stayed alive for eight seconds\n');
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await Promise.race([
      exit,
      delay(5000, undefined, { ref: false }).then(() => app.kill('SIGKILL')),
    ]);
  }
}
