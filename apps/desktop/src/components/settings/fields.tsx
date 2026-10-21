import type React from 'react';
import { Badge, Tooltip } from '../../ui/index.js';

export type SettingsRowProps = {
  title: string;
  description?: string | undefined;
  children: React.ReactNode;
};

export function SettingsRow({
  title,
  description,
  children,
}: SettingsRowProps): React.ReactElement {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-title">{title}</span>
        {description !== undefined ? (
          <span className="settings-row-description">{description}</span>
        ) : null}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export type SettingsSectionProps = {
  title: string;
  children: React.ReactNode;
};

export function SettingsSection({ title, children }: SettingsSectionProps): React.ReactElement {
  return (
    <section className="settings-section">
      <h2 className="settings-section-title">{title}</h2>
      {children}
    </section>
  );
}

export function NotYetAvailable(): React.ReactElement {
  return <Badge variant="neutral">Not yet available</Badge>;
}

export type DisabledControlProps = {
  reason: string;
  children: React.ReactElement;
};

export function DisabledControl({ reason, children }: DisabledControlProps): React.ReactElement {
  return (
    <span className="settings-disabled">
      <Tooltip label={reason}>{children}</Tooltip>
      <span className="settings-disabled-note">{reason}</span>
    </span>
  );
}

export type SettingsPageProps = {
  title: string;
  children: React.ReactNode;
};

export function SettingsPage({ title, children }: SettingsPageProps): React.ReactElement {
  return (
    <div className="settings-page">
      <h1 className="settings-page-title">{title}</h1>
      {children}
    </div>
  );
}
