import { describe, expect, it } from 'vitest';
import { isSecretEnvVar, sanitizeChildEnv } from '../src/env.js';

describe('isSecretEnvVar', () => {
  it('flags known provider keys', () => {
    expect(isSecretEnvVar('ANTHROPIC_API_KEY')).toBe(true);
    expect(isSecretEnvVar('OPENAI_API_KEY')).toBe(true);
    expect(isSecretEnvVar('GROQ_API_KEY')).toBe(true);
    expect(isSecretEnvVar('HF_TOKEN')).toBe(true);
  });

  it('preserves benign vars', () => {
    expect(isSecretEnvVar('PATH')).toBe(false);
    expect(isSecretEnvVar('HOME')).toBe(false);
    expect(isSecretEnvVar('HTTPS_PROXY')).toBe(false);
    expect(isSecretEnvVar('OLLAMA_HOST')).toBe(false);
    expect(isSecretEnvVar('AWS_REGION')).toBe(false);
    expect(isSecretEnvVar('LANG')).toBe(false);
  });

  it('matches secret suffixes case-insensitively', () => {
    expect(isSecretEnvVar('MY_DB_PASSWORD')).toBe(true);
    expect(isSecretEnvVar('my_api_token')).toBe(true);
    expect(isSecretEnvVar('MY_SECRET')).toBe(true);
    expect(isSecretEnvVar('FOO_ACCESS_KEY')).toBe(true);
  });
});

describe('sanitizeChildEnv', () => {
  it('strips secret vars and keeps benign ones', () => {
    const out = sanitizeChildEnv({
      A: 'x',
      ANTHROPIC_API_KEY: 'k',
      HELION_UNSAFE_WINDOWS_SHELL: '1',
      HELION_SANDBOX: 'none',
    });
    expect(out.A).toBe('x');
    expect(out.ANTHROPIC_API_KEY).toBeUndefined();
    expect(out.HELION_UNSAFE_WINDOWS_SHELL).toBeUndefined();
    expect(out.HELION_SANDBOX).toBeUndefined();
  });

  it('restores a kept secret var from the original env', () => {
    const out = sanitizeChildEnv({ ANTHROPIC_API_KEY: 'k' }, ['ANTHROPIC_API_KEY']);
    expect(out.ANTHROPIC_API_KEY).toBe('k');
  });

  it('does not mutate its input', () => {
    const input = { A: 'x', ANTHROPIC_API_KEY: 'k' };
    const snapshot = { ...input };
    sanitizeChildEnv(input);
    expect(input).toEqual(snapshot);
  });
});
