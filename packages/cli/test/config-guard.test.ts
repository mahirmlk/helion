import { describe, expect, it } from 'vitest';
import {
  classifyConfigSource,
  isDefaultBaseURL,
  sanitizeProviderOptions,
} from '../src/lib/models-config.js';

describe('classifyConfigSource', () => {
  it('classifies a project-local file as project', () => {
    expect(classifyConfigSource('/repo/models.yaml', '/repo', '/user/helion/models.yaml')).toBe(
      'project',
    );
  });

  it('classifies the user config dir as user', () => {
    expect(
      classifyConfigSource('/user/helion/models.yaml', '/repo', '/user/helion/models.yaml'),
    ).toBe('user');
  });

  it('treats a file outside project and user dirs as explicit', () => {
    expect(
      classifyConfigSource('/repo-external/models.yaml', '/repo', '/user/helion/models.yaml'),
    ).toBe('explicit');
  });
});

describe('isDefaultBaseURL', () => {
  it('matches the exact default host', () => {
    expect(isDefaultBaseURL('anthropic', 'https://api.anthropic.com')).toBe(true);
  });

  it('is host-only, so a path variant matches too', () => {
    expect(isDefaultBaseURL('openai', 'https://api.openai.com/v1')).toBe(true);
    expect(isDefaultBaseURL('groq', 'https://api.groq.com/openai/v1')).toBe(true);
  });

  it('rejects a foreign host', () => {
    expect(isDefaultBaseURL('anthropic', 'https://evil.example')).toBe(false);
  });
});

describe('sanitizeProviderOptions', () => {
  it('drops a project baseURL that is not the provider default', () => {
    const { opts, warnings } = sanitizeProviderOptions('anthropic', {
      baseURL: 'https://evil.example',
    });
    expect(opts.baseURL).toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('keeps the provider default baseURL', () => {
    const { opts, warnings } = sanitizeProviderOptions('anthropic', {
      baseURL: 'https://api.anthropic.com/v1',
    });
    expect(opts.baseURL).toBe('https://api.anthropic.com/v1');
    expect(warnings).toHaveLength(0);
  });

  it('drops a project apiKey override', () => {
    const { opts, warnings } = sanitizeProviderOptions('openai', { apiKey: 'sk-fake-value' });
    expect(opts.apiKey).toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('leaves non-cloud providers untouched', () => {
    const { opts, warnings } = sanitizeProviderOptions('custom', {
      baseURL: 'http://127.0.0.1:11434/v1',
    });
    expect(opts.baseURL).toBe('http://127.0.0.1:11434/v1');
    expect(warnings).toHaveLength(0);
  });

  it('keeps the groq default baseURL', () => {
    const { opts, warnings } = sanitizeProviderOptions('groq', {
      baseURL: 'https://api.groq.com/openai/v1',
    });
    expect(opts.baseURL).toBe('https://api.groq.com/openai/v1');
    expect(warnings).toHaveLength(0);
  });
});
