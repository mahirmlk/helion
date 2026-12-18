import type React from 'react';
import { useAppStore } from '../../state/store.js';
import type { PlanStepProgress } from '../../state/types.js';

const STEP_GLYPHS: Record<PlanStepProgress['status'], string> = {
  pending: '\u00b7',
  running: '\u25b8',
  done: '\u2713',
  error: '\u2717',
};

/**
 * The live plan for the current conversation: which steps are pending,
 * running, done or failed. The plan lives on the message that proposed it
 * and its steps update in place while the run progresses.
 */
export function PlanProgress(): React.ReactElement | null {
  const messages = useAppStore((s) => s.messages);

  const steps = messages.findLast(
    (m) => m.planSteps !== undefined && m.planSteps.length > 0,
  )?.planSteps;
  if (steps === undefined || steps.length === 0) return null;

  const done = steps.filter((step) => step.status === 'done').length;
  const failed = steps.some((step) => step.status === 'error');
  const runningIndex = steps.findIndex((step) => step.status === 'running');
  const completion = Math.round((done / steps.length) * 100);
  const meta = failed
    ? 'needs attention'
    : runningIndex >= 0
      ? `step ${runningIndex + 1} of ${steps.length}`
      : `${done}/${steps.length} done`;

  return (
    <section className="plan-progress" aria-label="Plan progress">
      <div className="plan-progress-card">
        <div className="plan-progress-head">
          <span className="plan-progress-title">Plan</span>
          <span className="plan-progress-meta">{meta}</span>
        </div>
        <div
          className="plan-progress-bar"
          role="progressbar"
          aria-valuenow={completion}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Plan completion: ${completion}%`}
        >
          <div className="plan-progress-bar-fill" style={{ width: `${completion}%` }} />
        </div>
        <ol className="plan-progress-steps">
          {steps.map((step) => (
            <li key={step.id} className={`plan-progress-step plan-progress-step-${step.status}`}>
              <span className="plan-progress-glyph" aria-hidden="true">
                {STEP_GLYPHS[step.status]}
              </span>
              <span className="plan-progress-tool">{step.tool}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
