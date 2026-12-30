import { closeSync, openSync, readSync } from 'node:fs';

export function nativeTarget(header) {
  if (header.length < 64) return null;
  if (header.readUInt16LE(0) === 0x5a4d) {
    const offset = header.readUInt32LE(60);
    if (
      offset + 6 <= header.length &&
      header.readUInt32LE(offset) === 0x4550 &&
      header.readUInt16LE(offset + 4) === 0x8664
    )
      return 'win32-x64';
  }
  if (
    header.readUInt32LE(0) === 0x464c457f &&
    header[4] === 2 &&
    header[5] === 1 &&
    header.readUInt16LE(18) === 62
  )
    return 'linux-x64';
  if (header.readUInt32LE(0) === 0xfeedfacf && header.readUInt32LE(4) === 0x0100000c)
    return 'darwin-arm64';
  return null;
}

export function verifyNative(file, expected = `${process.platform}-${process.arch}`) {
  const fd = openSync(file, 'r');
  try {
    const header = Buffer.alloc(4096);
    const target = nativeTarget(header.subarray(0, readSync(fd, header)));
    if (target !== expected) throw new Error(`${file}: expected ${expected}, found ${target}`);
    process.stdout.write(`Verified ${target} binary ${file}\n`);
  } finally {
    closeSync(fd);
  }
}
