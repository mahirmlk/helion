export type DiffLine = {
  kind: 'context' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
};

export const NO_NEWLINE_MARKER = '\u23CE no newline at end of file';

type Op = { type: 'eq' | 'add' | 'del'; lines: string[] };

const DEFAULT_MAX_CELLS = 4_000_000;

export function splitLines(s: string): string[] {
  return s.length === 0 ? [] : s.split('\n');
}

export function computeUnifiedDiff(
  before: string,
  after: string,
  maxCells: number = DEFAULT_MAX_CELLS,
): DiffLine[] {
  const endsWithNewline = { before: before.endsWith('\n'), after: after.endsWith('\n') };
  const a = dropTrailingEmpty(splitLines(before), endsWithNewline.before);
  const b = dropTrailingEmpty(splitLines(after), endsWithNewline.after);
  const out = flatOps(lcsOps(a, b, maxCells));
  if (endsWithNewline.before !== endsWithNewline.after && out.length > 0) {
    out.push({ kind: 'context', text: NO_NEWLINE_MARKER });
  }
  return out;
}

function dropTrailingEmpty(lines: string[], endsWithNewline: boolean): string[] {
  if (!endsWithNewline) return lines;
  const last = lines[lines.length - 1];
  return last === '' ? lines.slice(0, -1) : lines;
}

function lcsOps(a: string[], b: string[], maxCells: number): Op[] {
  const m = a.length;
  const n = b.length;
  if (m * n > maxCells) {
    // The O(m*n) DP table would exhaust memory for very large inputs.
    // Fall back to a whole-region replace: one del block, one add block.
    const ops: Op[] = [];
    if (m > 0) ops.push({ type: 'del', lines: [...a] });
    if (n > 0) ops.push({ type: 'add', lines: [...b] });
    return ops;
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
      }
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      pushOp(ops, 'eq', a[i]!);
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      pushOp(ops, 'del', a[i]!);
      i++;
    } else {
      pushOp(ops, 'add', b[j]!);
      j++;
    }
  }
  while (i < m) {
    pushOp(ops, 'del', a[i]!);
    i++;
  }
  while (j < n) {
    pushOp(ops, 'add', b[j]!);
    j++;
  }
  return ops;
}

function pushOp(ops: Op[], type: Op['type'], line: string): void {
  const last = ops[ops.length - 1];
  if (last && last.type === type) {
    last.lines.push(line);
  } else {
    ops.push({ type, lines: [line] });
  }
}

function flatOps(ops: Op[]): DiffLine[] {
  const out: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const op of ops) {
    for (const line of op.lines) {
      if (op.type === 'eq') {
        out.push({ kind: 'context', text: line, oldLine, newLine });
        oldLine++;
        newLine++;
      } else if (op.type === 'del') {
        out.push({ kind: 'del', text: line, oldLine });
        oldLine++;
      } else {
        out.push({ kind: 'add', text: line, newLine });
        newLine++;
      }
    }
  }
  return out;
}
