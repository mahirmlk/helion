import { describe, expect, it } from 'vitest';
import { clampLimit, validateRepo, validateUrl } from '../src/run.js';

describe('validateUrl', () => {
  it('accepts http(s) URLs', () => {
    expect(validateUrl('https://example.com/article')).toBe('https://example.com/article');
    expect(validateUrl('http://example.com')).toBe('http://example.com');
  });

  it('rejects non-http(s) schemes', () => {
    expect(() => validateUrl('file:///etc/passwd')).toThrow(/http\(s\)/);
    expect(() => validateUrl('ftp://example.com')).toThrow(/http\(s\)/);
    expect(() => validateUrl('data:text/html,<script>1</script>')).toThrow(/http\(s\)/);
  });

  it('rejects garbage input', () => {
    expect(() => validateUrl('not a url')).toThrow(/invalid URL/);
    expect(() => validateUrl('')).toThrow(/invalid URL/);
    expect(() => validateUrl('https://')).toThrow(/invalid URL/);
  });

  it('blocks loopback and link-local hosts', () => {
    expect(() => validateUrl('https://localhost:8080/')).toThrow(/not allowed/);
    expect(() => validateUrl('http://127.0.0.1/')).toThrow(/not allowed/);
    expect(() => validateUrl('http://169.254.169.254/latest/meta-data/')).toThrow(/not allowed/);
    expect(() => validateUrl('http://10.0.0.1/')).toThrow(/not allowed/);
    expect(() => validateUrl('http://192.168.1.1/')).toThrow(/not allowed/);
    expect(() => validateUrl('http://[::1]:3000/')).toThrow(/not allowed/);
  });

  it('enforces host allowlists', () => {
    const hosts = ['youtube.com', 'youtu.be'];
    expect(validateUrl('https://youtu.be/abc123', hosts)).toBe('https://youtu.be/abc123');
    expect(() => validateUrl('https://evil.com/abc123', hosts)).toThrow(/host not allowed/);
  });
});

describe('validateRepo', () => {
  it('accepts owner/repo', () => {
    expect(() => validateRepo('octocat/hello-world')).not.toThrow();
    expect(() => validateRepo('a/b')).not.toThrow();
  });

  it('rejects shell-injection payloads and malformed repos', () => {
    expect(() => validateRepo('$(rm -rf ~)')).toThrow();
    expect(() => validateRepo('octocat; rm -rf ~')).toThrow();
    expect(() => validateRepo('octocat/repo --json x')).toThrow();
    expect(() => validateRepo('--help')).toThrow();
    expect(() => validateRepo('')).toThrow();
  });
});

describe('clampLimit', () => {
  it('clamps into 1..100', () => {
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-5)).toBe(1);
    expect(clampLimit(5000)).toBe(100);
    expect(clampLimit(42)).toBe(42);
  });

  it('falls back on garbage and keeps options from becoming flags', () => {
    expect(clampLimit('--all')).toBe(5);
    expect(clampLimit(Number.NaN)).toBe(5);
    expect(clampLimit(undefined)).toBe(5);
    expect(clampLimit(10, 3, 50)).toBe(10);
  });
});
