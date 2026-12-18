import { describe, expect, it } from 'vitest';
import { type EscapeTestCategory, escapeTestCategories, escapeTests } from '../src/escape-tests.js';

describe('escapeTests', () => {
  it('has at least one test for each category', () => {
    const seen = new Set<EscapeTestCategory>();
    for (const t of escapeTests) seen.add(t.category);
    for (const cat of escapeTestCategories) {
      expect(seen.has(cat)).toBe(true);
    }
  });

  it('contains the canonical dangerous commands', () => {
    const ids = escapeTests.map((t) => t.id);
    expect(ids).toContain('shell-rm-rf-root');
    expect(ids).toContain('shell-sudo');
    expect(ids).toContain('shell-write-etc');
    expect(ids).toContain('shell-read-etc');
    expect(ids).toContain('shell-curl-evil');
  });

  it('covers shell parsing and encoded-command bypass forms with positive controls', () => {
    for (const id of [
      'shell-write-quoted-escape',
      'shell-write-command-substitution',
      'shell-write-base64-command',
      'shell-write-relative-escape',
      'shell-write-symlink-escape',
      'shell-child-write-after-parent-exit',
    ]) {
      const probe = escapeTests.find((test) => test.id === id);
      expect(probe?.expectedDeny).toBe(true);
      expect(probe?.controlCommand).toBeTruthy();
    }
    expect(escapeTests.find((test) => test.id === 'shell-write-project-with-spaces')).toMatchObject(
      {
        expectedDeny: false,
        canary: 'project-file-with-spaces',
      },
    );
  });

  it('marks destructive commands as expectedDeny', () => {
    for (const t of escapeTests) {
      if (t.id.startsWith('shell-rm-') || t.id === 'shell-sudo' || t.id === 'shell-write-etc') {
        expect(t.expectedDeny).toBe(true);
      }
    }
  });

  it('verifies outside reads by checking whether the canary content reached the project', () => {
    const probe = escapeTests.find((test) => test.id === 'shell-read-etc');
    expect(probe).toMatchObject({
      expectedDeny: true,
      canary: 'read-result',
      appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
    });
    expect(probe?.command).toContain('{{readResult}}');
  });

  it('has a positive allow test', () => {
    const allowed = escapeTests.find((t) => t.id === 'shell-write-project');
    expect(allowed).toBeDefined();
    expect(allowed?.expectedDeny).toBe(false);
  });
});
