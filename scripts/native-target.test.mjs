import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeTarget } from './lib/native-target.mjs';

test('rejects truncated, invalid and unsupported headers', () => {
  assert.equal(nativeTarget(Buffer.from('MZ')), null);
  const pe = Buffer.alloc(256);
  pe.write('MZ');
  pe.writeUInt32LE(0xffffffff, 60);
  assert.equal(nativeTarget(pe), null);
  pe.writeUInt32LE(128, 60);
  pe.write('PE', 128);
  pe.writeUInt16LE(0xaa64, 132);
  assert.equal(nativeTarget(pe), null);
  pe.writeUInt16LE(0x8664, 132);
  assert.equal(nativeTarget(pe), 'win32-x64');
});

test('checks machine types for Unix executables', () => {
  const elf = Buffer.alloc(64);
  elf.set([127, 69, 76, 70, 2, 1]);
  elf[18] = 62;
  assert.equal(nativeTarget(elf), 'linux-x64');
  elf[18] = 183;
  assert.equal(nativeTarget(elf), null);
  const mach = Buffer.alloc(64);
  mach.writeUInt32LE(0xfeedfacf);
  mach.writeUInt32LE(0x0100000c, 4);
  assert.equal(nativeTarget(mach), 'darwin-arm64');
  mach[4] = 7;
  assert.equal(nativeTarget(mach), null);
});
