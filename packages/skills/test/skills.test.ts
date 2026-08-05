import { describe, expect, it } from 'vitest';
import { parseSkillFile } from '../src/index.js';

describe('parseSkillFile', () => {
  it('parses a skill with frontmatter', () => {
    const raw = `---
description: Do a thing
---
The skill body.`;
    const out = parseSkillFile(raw);
    expect(out?.description).toBe('Do a thing');
    expect(out?.template).toBe('The skill body.');
  });

  it('returns null for missing frontmatter', () => {
    expect(parseSkillFile('no frontmatter')).toBeNull();
  });

  it('returns null for missing description', () => {
    const raw = `---
title: x
---
body`;
    expect(parseSkillFile(raw)).toBeNull();
  });
});
