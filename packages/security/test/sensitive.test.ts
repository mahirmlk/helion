import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/redact.js';
import { SENSITIVE_FILE_PATTERNS, isSensitivePath } from '../src/sensitive.js';

describe('isSensitivePath', () => {
  it('recognises environment files', () => {
    expect(isSensitivePath('.env')).toBe(true);
    expect(isSensitivePath('.env.local')).toBe(true);
    expect(isSensitivePath('.ENV.LOCAL')).toBe(true);
    expect(isSensitivePath('config/.env.production')).toBe(true);
  });

  it('does not flag the committed templates', () => {
    expect(isSensitivePath('.env.example')).toBe(false);
    expect(isSensitivePath('.env.sample')).toBe(false);
    expect(isSensitivePath('.env.template')).toBe(false);
  });

  it('recognises keys and certificates', () => {
    expect(isSensitivePath('server.pem')).toBe(true);
    expect(isSensitivePath('server.PEM')).toBe(true);
    expect(isSensitivePath('certs/private.key')).toBe(true);
    expect(isSensitivePath('id_rsa')).toBe(true);
    expect(isSensitivePath('keystore.jks')).toBe(true);
  });

  it('recognises credential files', () => {
    expect(isSensitivePath('.npmrc')).toBe(true);
    expect(isSensitivePath('.NPMRC')).toBe(true);
    expect(isSensitivePath('credentials.json')).toBe(true);
    expect(isSensitivePath('config/secrets.yaml')).toBe(true);
    expect(isSensitivePath('.netrc')).toBe(true);
  });

  it('does not flag ordinary source files', () => {
    for (const p of [
      'src/index.ts',
      'README.md',
      'package.json',
      'src/environment.ts',
      'src/keys.ts',
      'lib/credentials-helper.ts',
    ]) {
      expect(isSensitivePath(p), p).toBe(false);
    }
  });

  it('exposes the pattern list', () => {
    expect(SENSITIVE_FILE_PATTERNS.length).toBeGreaterThan(0);
  });
});

describe('redactSecrets', () => {
  it('redacts an OpenAI-style key', () => {
    const r = redactSecrets('token is sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(r.text).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(r.text).toContain('[redacted:openai-style-api-key]');
    expect(r.count).toBe(1);
  });

  it('redacts a GitHub token', () => {
    const r = redactSecrets('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(r.text).toContain('[redacted:github-token]');
  });

  it('redacts an AWS access key id', () => {
    const r = redactSecrets('AKIAIOSFODNN7EXAMPLE');
    expect(r.text).toContain('[redacted:aws-access-key-id]');
  });

  it('redacts a private key block', () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow...\n-----END RSA PRIVATE KEY-----';
    const r = redactSecrets(`before\n${key}\nafter`);
    expect(r.text).toContain('[redacted:private-key]');
    expect(r.text).not.toContain('MIIEow');
  });

  it('leaves ordinary code alone', () => {
    const code = [
      'const sk = computeKey(prefix);',
      'const key = "short";',
      'const id = "AKIA";',
      'export function add(a: number, b: number) { return a + b; }',
    ].join('\n');
    const r = redactSecrets(code);
    expect(r.text).toBe(code);
    expect(r.count).toBe(0);
  });

  it('reports the kinds without revealing the values', () => {
    const r = redactSecrets('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(r.kinds).toEqual(['openai-style-api-key']);
  });
});
