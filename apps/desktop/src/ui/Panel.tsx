import type React from 'react';

export type PanelProps = {
  title?: string | undefined;
  actions?: React.ReactNode | undefined;
  children: React.ReactNode;
  className?: string | undefined;
};

export function Panel({ title, actions, children, className }: PanelProps): React.ReactElement {
  const classes = ['hl-panel'];
  if (className) classes.push(className);
  return (
    <section className={classes.join(' ')}>
      {title !== undefined || actions !== undefined ? (
        <header className="hl-panel-header">
          {title !== undefined ? <span className="hl-panel-title">{title}</span> : null}
          {actions !== undefined ? <span className="hl-panel-actions">{actions}</span> : null}
        </header>
      ) : null}
      <div className="hl-panel-body">{children}</div>
    </section>
  );
}
