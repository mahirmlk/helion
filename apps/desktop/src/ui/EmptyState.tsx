import type React from 'react';

export type EmptyStateProps = {
  title: string;
  description?: string | undefined;
  icon?: React.ReactNode | undefined;
  action?: React.ReactNode | undefined;
  className?: string | undefined;
};

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateProps): React.ReactElement {
  const classes = ['hl-empty-state'];
  if (className) classes.push(className);
  return (
    <div className={classes.join(' ')}>
      {icon !== undefined ? <div className="hl-empty-state-icon">{icon}</div> : null}
      <h3 className="hl-empty-state-title">{title}</h3>
      {description !== undefined ? (
        <p className="hl-empty-state-description">{description}</p>
      ) : null}
      {action !== undefined ? <div className="hl-empty-state-action">{action}</div> : null}
    </div>
  );
}
