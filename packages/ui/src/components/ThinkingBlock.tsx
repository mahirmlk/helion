import { useState } from 'react';

export type ThinkingBlockProps = {
  text: string;
  streaming?: boolean;
};

export function ThinkingBlock({ text, streaming }: ThinkingBlockProps): React.ReactElement {
  const [expanded, setExpanded] = useState(false);

  if (text.length === 0 && !streaming) return <span />;

  return (
    <div
      style={{
        margin: '4px 0',
        borderRadius: 4,
        background: 'rgb(255 255 255 / 3%)',
        color: 'var(--text-tertiary, #888)',
        fontSize: 12,
        fontFamily: 'var(--font-mono, monospace)',
      }}
    >
      <button
        type="button"
        style={{
          display: 'block',
          width: '100%',
          padding: '4px 8px',
          borderRadius: 4,
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          font: 'inherit',
          cursor: 'pointer',
          textAlign: 'left',
        }}
        onClick={() => setExpanded((v) => !v)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 10 }}>{expanded ? '▾' : '▸'}</span>
          <span style={{ opacity: 0.6 }}>thinking</span>
          {streaming && <span style={{ opacity: 0.4 }}>…</span>}
        </div>
      </button>
      {expanded && text.length > 0 && (
        <pre
          style={{
            margin: '0',
            padding: '0 8px 4px',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: 11,
            lineHeight: 1.4,
          }}
        >
          {text}
        </pre>
      )}
    </div>
  );
}
