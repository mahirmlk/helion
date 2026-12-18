import { describe, expect, it } from 'vitest';
import { MODEL_PRICING, UsageTracker, costFor, pricingFor } from '../src/usage.js';

describe('MODEL_PRICING', () => {
  it('has entries for common models', () => {
    expect(MODEL_PRICING['claude-sonnet-4-5']).toBeDefined();
    expect(MODEL_PRICING['gpt-4o']).toBeDefined();
    expect(MODEL_PRICING['llama-3.1-70b-versatile']).toBeDefined();
  });

  it('pricingFor returns zero for unknown models', () => {
    expect(pricingFor('totally-unknown-model').inputUsdPer1M).toBe(0);
  });
});

describe('costFor', () => {
  it('computes input+output cost', () => {
    const cost = costFor('claude-sonnet-4-5', 1_000_000, 1_000_000);
    expect(cost).toBeCloseTo(18, 5);
  });

  it('prices uncached input separately from cache reads and writes', () => {
    const cachedCost = costFor('claude-sonnet-4-5', 1_000_000, 100_000, {
      readInputTokens: 800_000,
      creationInputTokens: 200_000,
    });
    // Uncached input is $3; read is $0.24; write is $0.75; output is $1.50.
    expect(cachedCost).toBeCloseTo(3 + 0.8 * 0.3 + 0.2 * 3.75 + 0.1 * 15, 5);
    expect(cachedCost).toBeLessThan(costFor('claude-sonnet-4-5', 2_000_000, 100_000));
  });
});

describe('UsageTracker', () => {
  it('records usage and accumulates cost', () => {
    const t = new UsageTracker({ model: 'claude-sonnet-4-5' });
    t.record(500_000, 100_000);
    const snap = t.snapshot();
    expect(snap.inputTokens).toBe(500_000);
    expect(snap.outputTokens).toBe(100_000);
    expect(snap.costUsd).toBeGreaterThan(0);
  });

  it('tracks cache read and creation tokens', () => {
    const t = new UsageTracker({ model: 'claude-sonnet-4-5' });
    t.record(1_000_000, 0, { readInputTokens: 800_000, creationInputTokens: 200_000 });
    const snap = t.snapshot();
    expect(snap.cacheReadTokens).toBe(800_000);
    expect(snap.cacheCreationTokens).toBe(200_000);
  });

  it('wouldExceedBudget reflects the budget', () => {
    const t = new UsageTracker({ model: 'claude-sonnet-4-5', budgetUsd: 0.01 });
    expect(t.wouldExceedBudget(1_000_000, 1_000_000)).toBe(true);
    expect(t.wouldExceedBudget(0, 0)).toBe(false);
  });

  it('invokes onExceed when total exceeds budget', () => {
    let called = false;
    const t = new UsageTracker({
      model: 'claude-sonnet-4-5',
      budgetUsd: 0.001,
      onExceed: () => {
        called = true;
      },
    });
    t.record(10_000_000, 1_000_000);
    expect(called).toBe(true);
  });
});

describe('UsageTracker — token budget', () => {
  it('counts cached input tokens toward the token ceiling', () => {
    const t = new UsageTracker({ model: 'claude-sonnet-4-5', budgetTokens: 1_000 });
    t.record(100, 100, { readInputTokens: 500, creationInputTokens: 300 });
    expect(t.wouldExceedBudget(1, 0)).toBe(true);
  });

  it('fires onExceed from the token ceiling even for unpriced models', () => {
    let called = false;
    const t = new UsageTracker({
      model: 'custom/local-model',
      budgetTokens: 1_000,
      onExceed: () => {
        called = true;
      },
    });
    t.record(600, 0);
    expect(called).toBe(false);
    t.record(600, 0);
    expect(called).toBe(true);
    expect(t.wouldExceedBudget(0, 0)).toBe(true);
  });

  it('budgetTokens: 0 disables the token ceiling', () => {
    const t = new UsageTracker({ model: 'custom/local-model', budgetTokens: 0 });
    t.record(10_000_000, 10_000_000);
    expect(t.wouldExceedBudget(0, 0)).toBe(false);
  });

  it('token budget counts in+out together', () => {
    const t = new UsageTracker({ model: 'x', budgetTokens: 100 });
    t.record(50, 50);
    expect(t.wouldExceedBudget(0, 0)).toBe(false);
    expect(t.wouldExceedBudget(1, 0)).toBe(true);
  });
});
