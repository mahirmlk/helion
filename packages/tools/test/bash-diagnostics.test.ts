import { describe, expect, it } from 'vitest';
import {
  extractDiagnostics,
  formatDiagnosticsBlock,
  stripAnsi,
} from '../src/builtin/bash-diagnostics.js';

describe('bash diagnostics extraction', () => {
  it('parses GCC-style file:line:col: error', () => {
    const d = extractDiagnostics("src/main.c:10:5: error: expected ';' before '}'");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({
      file: 'src/main.c',
      line: 10,
      column: 5,
      severity: 'error',
      message: "expected ';' before '}'",
    });
  });

  it('parses file:line: warning without a column', () => {
    const d = extractDiagnostics('src/a.ts:12: warning: unused variable x');
    expect(d[0]).toMatchObject({
      file: 'src/a.ts',
      line: 12,
      severity: 'warning',
      message: 'unused variable x',
    });
    expect(d[0]?.column).toBeUndefined();
  });

  it('parses tsc-pretty paren format with column', () => {
    const d = extractDiagnostics('src/a.ts(7,3): error TS2322: Type "x" is not assignable');
    expect(d[0]).toMatchObject({
      file: 'src/a.ts',
      line: 7,
      column: 3,
      severity: 'error',
      message: 'TS2322: Type "x" is not assignable',
    });
  });

  it('parses file:line bare location without severity', () => {
    const d = extractDiagnostics('src/base.js:3: undefined is not a function');
    expect(d[0]).toMatchObject({
      file: 'src/base.js',
      line: 3,
      severity: 'info',
    });
  });

  it('dedupes identical lines', () => {
    const text = 'a.ts:1: error: oops\na.ts:1: error: oops\n';
    expect(extractDiagnostics(text)).toHaveLength(1);
  });

  it('sorts errors before warnings, by file then line', () => {
    const d = extractDiagnostics(
      ['z.ts:2: warning: tweak', 'a.ts:9: error: bad', 'a.ts:1: error: bad too'].join('\n'),
    );
    expect(d.map((x) => `${x.file}:${x.line}`)).toEqual(['a.ts:1', 'a.ts:9', 'z.ts:2']);
  });

  it('ignores lines that are not diagnostics', () => {
    const d = extractDiagnostics('hello world\nBuild succeeded\ntime: 12.5s\n');
    expect(d).toHaveLength(0);
  });

  it('strips ANSI color codes before matching', () => {
    const raw = '\u001b[31msrc/x.ts:1:1: error: boom\u001b[0m';
    expect(stripAnsi(raw)).not.toContain('\u001b');
    const d = extractDiagnostics(raw);
    expect(d[0]?.severity).toBe('error');
  });

  it('caps the number of returned diagnostics', () => {
    const lines: string[] = [];
    for (let i = 1; i <= 80; i++) lines.push(`f.ts:${i}: error: #${i}`);
    expect(extractDiagnostics(lines.join('\n'))).toHaveLength(50);
  });

  it('formatDiagnosticsBlock returns empty for no diagnostics', () => {
    expect(formatDiagnosticsBlock([])).toBe('');
  });

  it('formatDiagnosticsBlock produces a JSON block', () => {
    const block = formatDiagnosticsBlock(extractDiagnostics('a.ts:1: error: nope'));
    expect(block).toContain('\n[diagnostics_json]');
    const parsed = JSON.parse(block.split('[diagnostics_json] ')[1] as string);
    expect(parsed[0]?.file).toBe('a.ts');
  });
});
