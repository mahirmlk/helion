import { describe, expect, it } from 'vitest';
import { parseModelHint, sanitizeOptions, sanitizeUrl } from '../framework/provider.js';

describe('eval provider selection', () => {
  it('parses provider:model and bare model hints', () => {
    expect(parseModelHint('openai:gpt-4o', undefined)).toEqual({
      providerId: 'openai',
      model: 'gpt-4o',
    });
    expect(parseModelHint('gpt-4o', undefined)).toEqual({ model: 'gpt-4o' });
    expect(parseModelHint(undefined, 'ollama')).toEqual({ providerId: 'ollama' });
  });

  it('never retains api keys and strips credentials from base URLs', () => {
    const options = sanitizeOptions({
      apiKey: 'sk-secret',
      baseURL: 'https://user:pass@example.com/v1?token=abc',
      toolCalling: 'native',
      nested: { apiKey: 'sk-secret' },
    });
    expect(options).toEqual({
      baseURL: 'https://example.com',
      toolCalling: 'native',
    });
    expect(JSON.stringify(options)).not.toContain('sk-secret');
    expect(sanitizeUrl('not a url')).toBe('[invalid-url]');
  });
});
