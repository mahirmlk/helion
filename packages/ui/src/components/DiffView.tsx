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

function sideBySide(lines: DiffLine[]): { left: DiffLine[]; right: DiffLine[] } {
  const left: DiffLine[] = [];
  const right: DiffLine[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.kind === 'context') {
      left.push(cur);
      right.push(cur);
      i++;
    } else if (cur.kind === 'del') {
      const del = cur;
      const next = lines[i + 1];
      if (next && next.kind === 'add') {
        left.push(del);
        right.push(next);
        i += 2;
      } else {
        left.push(del);
        right.push({ kind: 'context', text: '' });
        i++;
      }
    } else {
      left.push({ kind: 'context', text: '' });
      right.push(cur);
      i++;
    }
  }
  return { left, right };
}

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

  const visible = useMemo(() => {
    if (context < 0) return flat;
    const out: DiffLine[] = [];
    let i = 0;
    while (i < flat.length) {
      const cur = flat[i]!;
      if (cur.kind === 'context') {
        out.push(cur);
        i++;
        continue;
      }
      let j = i;
      while (j < flat.length && flat[j]!.kind !== 'context') j++;
      const start = Math.max(0, i - context);
      const end = Math.min(flat.length, j + context);
      if (start > 0 && out.length > 0 && out[out.length - 1]!.kind === 'context') {
        out.push({ kind: 'context', text: '\u22EE' });
      }
      for (let k = start; k < end; k++) {
        const ln = flat[k]!;
        if (ln.kind === 'context' && (k < i || k >= j)) continue;
        out.push(ln);
      }
      i = j;
      if (i < flat.length) {
        out.push({ kind: 'context', text: '\u22EE' });
      }
    }
    return out;
  }, [flat, context]);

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
      {side === 'unified' ? renderUnified(visible) : renderSideBySide(sideBySide(visible))}
    </div>
  );
}

function rowKey(prefix: string, l: DiffLine): string {
  return `${prefix}-${l.oldLine ?? '-'}-${l.newLine ?? '-'}-${l.kind}-${l.text.length}`;
}

function renderUnified(lines: DiffLine[]): React.ReactElement {
  return (
    <div style={MONO_STYLE}>
      {lines.map((l) => (
        <div key={rowKey('u', l)} style={ROW_STYLE[l.kind]}>
          <span style={GUTTER_STYLE}>{l.oldLine ?? ''}</span>
          <span style={GUTTER_STYLE}>{l.newLine ?? ''}</span>
          <span style={{ width: 14, display: 'inline-block' }}>
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
          </span>
          <span>{l.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}

function renderSideBySide(pair: { left: DiffLine[]; right: DiffLine[] }): React.ReactElement {
  return (
    <div style={{ ...MONO_STYLE, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0 }}>
      <div>
        {pair.left.map((l) => (
          <div key={rowKey('l', l)} style={ROW_STYLE[l.kind]}>
            <span style={GUTTER_STYLE}>{l.oldLine ?? ''}</span>
            <span>{l.text || ' '}</span>
          </div>
        ))}
      </div>
      <div style={{ borderLeft: '1px solid #374151' }}>
        {pair.right.map((l) => (
          <div key={rowKey('r', l)} style={ROW_STYLE[l.kind]}>
            <span style={GUTTER_STYLE}>{l.newLine ?? ''}</span>
            <span>{l.text || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
