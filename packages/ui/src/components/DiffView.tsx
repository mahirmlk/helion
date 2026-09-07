import { useMemo } from 'react';
import { type DiffLine, computeUnifiedDiff } from '../render/diff.js';

export type DiffSide = 'left' | 'right' | 'unified';

export type { DiffLine };

export type DiffViewProps = {
  before: string;
  after: string;
  context?: number;
  side?: DiffSide;
  filename?: string;
};

const ROW_STYLE: Record<DiffLine['kind'], React.CSSProperties> = {
  context: {},
  add: { background: 'rgba(34, 197, 94, 0.12)' },
  del: { background: 'rgba(239, 68, 68, 0.12)' },
};

const GUTTER_STYLE: React.CSSProperties = {
  display: 'inline-block',
  width: 40,
  textAlign: 'right',
  paddingRight: 6,
  color: '#6b7280',
  userSelect: 'none',
  fontVariantNumeric: 'tabular-nums',
};

const MONO_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 12,
  whiteSpace: 'pre',
};

export function DiffView({
  before,
  after,
  context = 3,
  side = 'unified',
  filename,
}: DiffViewProps): React.ReactElement {
  const flat = useMemo(() => computeUnifiedDiff(before, after), [before, after]);

  const visible = useMemo(() => trimContext(flat, context), [flat, context]);

  return (
    <div
      style={{
        border: '1px solid #374151',
        borderRadius: 4,
        background: '#0b0d12',
        color: '#e5e7eb',
        padding: 8,
        overflow: 'auto',
      }}
    >
      {filename ? (
        <div style={{ color: '#9ca3af', fontSize: 12, marginBottom: 6 }}>{filename}</div>
      ) : null}
      {side === 'unified'
        ? renderColumn(visible, 'unified', 'both')
        : renderColumn(
            visible.filter((l) => (side === 'left' ? l.kind !== 'add' : l.kind !== 'del')),
            side,
            side === 'left' ? 'old' : 'new',
          )}
    </div>
  );
}

function trimContext(lines: DiffLine[], context: number): DiffLine[] {
  if (context < 0) return lines;
  const keep = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.kind === 'context') continue;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) {
      keep.add(k);
    }
  }
  const out: DiffLine[] = [];
  let prev = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!keep.has(i)) continue;
    if (prev !== -1 && i > prev + 1) {
      out.push({ kind: 'context', text: '\u22EE' });
    }
    out.push(lines[i]!);
    prev = i;
  }
  return out;
}

function rowKey(prefix: string, l: DiffLine, index: number): string {
  return `${prefix}-${index}-${l.oldLine ?? '-'}-${l.newLine ?? '-'}-${l.kind}-${l.text.length}`;
}

function renderColumn(
  lines: DiffLine[],
  prefix: string,
  gutter: 'old' | 'new' | 'both',
): React.ReactElement {
  return (
    <div style={MONO_STYLE}>
      {lines.map((l, idx) => (
        <div key={rowKey(prefix, l, idx)} style={ROW_STYLE[l.kind]}>
          {gutter === 'new' ? null : <span style={GUTTER_STYLE}>{l.oldLine ?? ''}</span>}
          {gutter === 'old' ? null : <span style={GUTTER_STYLE}>{l.newLine ?? ''}</span>}
          <span style={{ width: 14, display: 'inline-block' }}>
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
          </span>
          <span>{l.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}
