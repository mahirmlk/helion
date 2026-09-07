import { describe, expect, it } from 'vitest';
import { isBlockedHost, validateUrl } from '../src/run.js';

describe('SSRF host blocking', () => {
  it('blocks localhost and loopback spellings', () => {
    expect(isBlockedHost('localhost')).toBe(true);
    expect(isBlockedHost('127.0.0.1')).toBe(true);
    expect(isBlockedHost('127.1')).toBe(true);
    expect(isBlockedHost('0.0.0.0')).toBe(true);
    expect(isBlockedHost('0')).toBe(true);
    expect(isBlockedHost('::1')).toBe(true);
  });

  it('blocks decimal/octal/hex IPv4 encodings of loopback', () => {
    expect(isBlockedHost('2130706433')).toBe(true); // 127.0.0.1 as decimal
    expect(isBlockedHost('0x7f000001')).toBe(true); // 127.0.0.1 as hex
    expect(isBlockedHost('0177.0.0.01')).toBe(true); // octal first octet
  });

  it('blocks private / link-local / CGNAT ranges', () => {
    expect(isBlockedHost('10.1.2.3')).toBe(true);
    expect(isBlockedHost('192.168.0.1')).toBe(true);
    expect(isBlockedHost('172.16.5.4')).toBe(true);
    expect(isBlockedHost('172.31.255.255')).toBe(true);
    expect(isBlockedHost('169.254.10.20')).toBe(true);
    expect(isBlockedHost('100.64.0.1')).toBe(true);
    expect(isBlockedHost('fc00::1')).toBe(true);
    expect(isBlockedHost('fe80::1')).toBe(true);
    expect(isBlockedHost('::ffff:127.0.0.1')).toBe(true);
  });

  it('blocks .local names and empty hosts', () => {
    expect(isBlockedHost('printer.local')).toBe(true);
    expect(isBlockedHost('')).toBe(true);
  });

  it('allows public hosts', () => {
    expect(isBlockedHost('example.com')).toBe(false);
    expect(isBlockedHost('8.8.8.8')).toBe(false);
    expect(isBlockedHost('93.184.216.34')).toBe(false);
    // 172.32.x is public (just past the 172.16/12 private range)
    expect(isBlockedHost('172.32.0.1')).toBe(false);
  });

  it('validateUrl rejects blocked hosts', () => {
    expect(() => validateUrl('http://127.0.0.1/x')).toThrow();
    expect(() => validateUrl('http://2130706433/x')).toThrow();
    expect(() => validateUrl('http://example.com/x')).not.toThrow();
  });
});
