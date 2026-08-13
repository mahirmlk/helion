export type PlanStep = {
  id: string;
  tool: string;
  args: unknown;
  rationale: string;
  status?: 'pending' | 'running' | 'done' | 'error';
};

export type PlanProgressProps = {
  steps: PlanStep[];
  text?: string;
};

const STATUS_ICON: Record<string, string> = {
  running: '◐',
  done: '✓',
  error: '✗',
  pending: '·',
};

export function PlanProgress({ steps, text }: PlanProgressProps): React.ReactElement {
  return (
    <div
      style={{
        padding: '6px 10px',
        margin: '4px 0',
        borderRadius: 4,
        background: 'rgb(168 85 247 / 5%)',
        fontSize: 13,
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          color: '#a855f7',
          marginBottom: 4,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
        }}
      >
        plan
      </div>
      {steps.map((step, i) => (
        <div
          key={step.id}
          style={{
            display: 'flex',
            gap: 6,
            padding: '2px 0',
            color: 'var(--text-secondary, #aaa)',
            fontSize: 12,
          }}
        >
          <span style={{ opacity: 0.5, minWidth: 16, textAlign: 'right' }}>
            {String(i + 1).padStart(2, ' ')}.
          </span>
          <span style={{ color: 'var(--text-primary, #ddd)', fontWeight: 500 }}>{step.tool}</span>
          <span style={{ opacity: 0.5 }}>— {step.rationale}</span>
          {step.status && (
            <span style={{ marginLeft: 'auto', opacity: 0.6 }}>
              {STATUS_ICON[step.status] ?? '·'}
            </span>
          )}
        </div>
      ))}
      {text && (
        <div style={{ marginTop: 6, color: 'var(--text-secondary, #aaa)', fontSize: 12 }}>
          {text}
        </div>
      )}
    </div>
  );
}
