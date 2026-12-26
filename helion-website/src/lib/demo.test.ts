import { describe, expect, it } from 'vitest';
import {
  commands,
  checkExamples,
  files,
  initialDemo,
  patch,
  response,
  sampleSearch,
  source,
  toggleFix,
} from './demo';
import { repo, setup } from './product';

describe('Atlas demo', () => {
  it('offers only supported starter commands', () => {
    for (const input of Object.keys(commands)) expect(response('/help')).toContain(input);
    expect(response(' /plan search ')).toContain('Return []');
    expect(response('/diff search.ts')).toContain(patch);
    expect(response('/doctor')).toContain('Local model');
    expect(response('/diff', true)).toContain('Applied to sample');
    expect(response('/diff')).toContain('Proposed');
  });

  it('keeps arbitrary input and paths outside the sample', () => {
    expect(response('pwd')).toContain('/help');
    expect(response('/diff ../secret')).not.toContain(patch);
  });

  it('applies only the proposed addition and restores the original', () => {
    const before = source('src/search.ts', false);
    const after = source('src/search.ts', true);
    const addition = patch
      .split('\n')
      .find((line) => line.startsWith('+'))
      ?.slice(1);
    expect(addition).toBeTruthy();
    expect(after.replace(addition + '\n', '')).toBe(before);
    expect(source('src/search.ts', false)).toBe(before);
    for (const file of files.slice(1)) expect(source(file, false)).toBe(source(file, true));
  });

  it('checks real results and invalidates them on apply and undo without losing input', () => {
    const before = { ...initialDemo, query: '  LoN ', checks: checkExamples(false) };
    expect(before.checks.map((c) => c.passed)).toEqual([false, false, true, true]);
    expect(sampleSearch('   ', false)).toEqual(['London', 'Lisbon', 'Tokyo']);
    const after = toggleFix(before);
    expect(after.checks).toBeNull();
    expect(sampleSearch(after.query, after.applied)).toEqual(['London']);
    expect(checkExamples(after.applied).map((c) => c.actual)).toEqual([
      [],
      [],
      ['London'],
      ['Tokyo'],
    ]);
    const restored = toggleFix({ ...after, checks: checkExamples(true) });
    expect(restored).toMatchObject({ query: before.query, applied: false, checks: null });
  });
});

it('uses source setup for both products', () => {
  for (const steps of Object.values(setup)) expect(steps).toContain('git clone ' + repo + '.git');
  expect(setup.CLI).toContain('build:cli');
  expect(setup.Desktop).toContain('tauri:dev');
});
