import { describe, expect, it } from 'vitest';
import { OpenAICompatProvider } from '../src/openai-compat.js';

const DEFAULT_MAX_CONTEXT = 128_000;
const MIN_MAX_CONTEXT = 1_000;
const MAX_MAX_CONTEXT = 10_000_000;

function makeProvider(maxContextTokens?: number): OpenAICompatProvider {
  return new OpenAICompatProvider({
    apiKey: 'test',
    model: 'mock/model',
    ...(maxContextTokens !== undefined ? { maxContextTokens } : {}),
  });
}

describe('OpenAICompatProvider — maxContextTokens capability', () => {
  it('defaults to 128_000 when the option is absent', () => {
    expect(makeProvider().capabilities.maxContextTokens).toBe(DEFAULT_MAX_CONTEXT);
  });

  it('uses an explicit in-range value verbatim', () => {
    expect(makeProvider(8_192).capabilities.maxContextTokens).toBe(8_192);
    expect(makeProvider(1_000_000).capabilities.maxContextTokens).toBe(1_000_000);
  });

  it('clamps out-of-range positive integers to [1_000, 10_000_000]', () => {
    expect(makeProvider(500).capabilities.maxContextTokens).toBe(MIN_MAX_CONTEXT);
    expect(makeProvider(99_999_999).capabilities.maxContextTokens).toBe(MAX_MAX_CONTEXT);
  });

  it('ignores non-positive-integer values and falls back to the default', () => {
    expect(makeProvider(0).capabilities.maxContextTokens).toBe(DEFAULT_MAX_CONTEXT);
    expect(makeProvider(-8_192).capabilities.maxContextTokens).toBe(DEFAULT_MAX_CONTEXT);
    expect(makeProvider(4096.5).capabilities.maxContextTokens).toBe(DEFAULT_MAX_CONTEXT);
    expect(makeProvider(Number.NaN).capabilities.maxContextTokens).toBe(DEFAULT_MAX_CONTEXT);
    expect(makeProvider(Number.POSITIVE_INFINITY).capabilities.maxContextTokens).toBe(
      DEFAULT_MAX_CONTEXT,
    );
  });
});
