export type GhostEditPreviewProps = {
  name: string;
  path?: string;
  preview?: string;
  ready: boolean;
};

export function GhostEditPreview({
  name,
  path,
  preview,
  ready,
}: GhostEditPreviewProps): React.ReactElement {
  const displayPath = path ?? name;
  const lines = preview?.split('\n') ?? [];
  const truncated = lines.length > 12;
  const visible = truncated ? lines.slice(0, 12) : lines;

  return (
    <div
      style={{
        padding: '6px 10px',
        margin: '4px 0',
        borderRadius: 4,
        background: 'rgb(6 182 212 / 5%)',
        border: `1px solid ${ready ? 'rgb(6 182 212 / 20%)' : 'rgb(255 255 255 / 5%)'}`,
        fontSize: 12,
        fontFamily: 'var(--font-mono, monospace)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          marginBottom: 4,
          color: 'var(--text-secondary, #aaa)',
          fontSize: 11,
        }}
      >
        <span style={{ color: '#06b6d4', fontWeight: 600 }}>ghost edit</span>
        <span style={{ opacity: 0.6 }}>{displayPath}</span>
        {!ready && <span style={{ marginLeft: 'auto', opacity: 0.4 }}>preparing…</span>}
      </div>
      {ready && visible.length > 0 && (
        <pre
          style={{
            margin: 0,
            padding: 0,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: 11,
            lineHeight: 1.4,
            color: 'var(--text-primary, #ddd)',
          }}
        >
          {visible.join('\n')}
          {truncated && '\n…'}
        </pre>
      )}
    </div>
  );
}
