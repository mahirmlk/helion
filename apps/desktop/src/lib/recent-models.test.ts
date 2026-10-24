import { beforeEach, describe, expect, it } from 'vitest';
import { getRecentModels, pushRecentModel } from './recent-models.js';

beforeEach(() => {
  window.localStorage.clear();
});

describe('recent models', () => {
  it('starts empty', () => {
    expect(getRecentModels()).toEqual([]);
  });

  it('records models in use order and ignores blanks', () => {
    pushRecentModel('claude-sonnet-4-5');
    pushRecentModel('  ');
    pushRecentModel('qwen2.5-coder:7b');
    expect(getRecentModels()).toEqual(['qwen2.5-coder:7b', 'claude-sonnet-4-5']);
  });

  it('moves a repeated model to the front instead of duplicating it', () => {
    pushRecentModel('a');
    pushRecentModel('b');
    pushRecentModel('a');
    expect(getRecentModels()).toEqual(['a', 'b']);
  });

  it('keeps at most five entries', () => {
    for (const model of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']) {
      pushRecentModel(model);
    }
    expect(getRecentModels()).toEqual(['m7', 'm6', 'm5', 'm4', 'm3']);
  });

  it('drops malformed persisted entries instead of crashing', () => {
    window.localStorage.setItem('helion.models.recent.v1', JSON.stringify(['ok', 3, null, '']));
    expect(getRecentModels()).toEqual(['ok']);
  });
});
