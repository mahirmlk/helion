import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function stage(t) {
  const directory = mkdtempSync(join(tmpdir(), 'helion launcher '));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
  const launcher = join(directory, 'launcher.mjs');
  copyFileSync(join(import.meta.dirname, 'lib/npm-launcher.mjs'), launcher);
  const extension = process.platform === 'win32' ? '.exe' : '';
  copyFileSync(process.execPath, join(directory, `helion${extension}`));
  return {
    helper: join(directory, `helion-sandbox${extension}`),
    run: (...args) =>
      spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8', timeout: 10000 }),
  };
}

test('forwards literal arguments and propagates nonzero exits', (t) => {
  const { helper, run } = stage(t);
  writeFileSync(helper, 'fixture');
  const args = ['two words', '--flag', 'a&b', '$HOME', ''];
  const result = run(
    '-e',
    'process.stdout.write(JSON.stringify(process.argv.slice(1))); process.exitCode = 17;',
    '--',
    ...args,
  );
  assert.equal(result.status, 17, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), args);
});

test('refuses to start without an adjacent nonempty helper', (t) => {
  const { helper, run } = stage(t);
  for (const empty of [false, true]) {
    if (empty) writeFileSync(helper, '');
    const result = run('--version');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /helion-sandbox/);
    assert.equal(result.stdout, '');
  }
});

test('preserves termination by signal', { skip: process.platform === 'win32' }, (t) => {
  const { helper, run } = stage(t);
  writeFileSync(helper, 'fixture');
  const result = run('-e', 'process.kill(process.pid, "SIGTERM")');
  assert.equal(result.signal, 'SIGTERM');
});
