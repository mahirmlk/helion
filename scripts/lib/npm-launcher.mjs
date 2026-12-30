#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = dirname(fileURLToPath(import.meta.url));
const extension = process.platform === 'win32' ? '.exe' : '';
const executable = join(bin, `helion${extension}`);
const helper = join(bin, `helion-sandbox${extension}`);

for (const file of [executable, helper]) {
  const entry = statSync(file, { throwIfNoEntry: false });
  if (!entry?.isFile() || !entry.size) {
    console.error(`Missing or empty ${file}. Reinstall the Helion package for your platform.`);
    process.exit(1);
  }
}

const child = spawn(executable, process.argv.slice(2), { stdio: 'inherit' });
const forward = (signal) => child.kill(signal);
const signals = process.platform === 'win32' ? ['SIGTERM'] : ['SIGINT', 'SIGTERM', 'SIGHUP'];
for (const signal of signals) process.on(signal, forward);
child.on('error', (error) => {
  console.error(`Could not run Helion: ${error.message}`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  for (const name of signals) process.off(name, forward);
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
