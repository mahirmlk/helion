import type React from 'react';
import { Badge, IconLogoMark } from '../../ui/index.js';
import { SettingsPage, SettingsSection } from './fields.js';
import { useAppInfo } from './useAppInfo.js';

const REPO_URL = 'https://github.com/mahirmlk/helion';

export function AboutPage(): React.ReactElement {
  const appInfo = useAppInfo();

  return (
    <SettingsPage title="About">
      <SettingsSection title="Helion">
        <IconLogoMark size={32} />
        <p className="settings-prose">
          A dual-interface AI agent harness for cloud and local models.
        </p>
        <p className="settings-prose">
          <Badge variant="accent">
            {appInfo !== null ? `helion v${appInfo.version}` : 'helion'}
          </Badge>
        </p>
      </SettingsSection>

      <SettingsSection title="Runtime">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Agent runtime</span>
            <span className="settings-row-description">Sidecar process driving sessions.</span>
          </div>
          <span>{appInfo !== null ? `v${appInfo.version}` : '—'}</span>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Rust edition requirement</span>
            <span className="settings-row-description">
              Minimum Rust version from package metadata — not proof of the compiler that built this
              binary.
            </span>
          </div>
          <span>{appInfo !== null ? appInfo.rustVersion : '-'}</span>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Framework</span>
            <span className="settings-row-description">Desktop shell.</span>
          </div>
          <span>Tauri 2</span>
        </div>
      </SettingsSection>

      <SettingsSection title="Links">
        <div className="settings-actions">
          <a className="hl-link" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a
            className="hl-link"
            href={`${REPO_URL}/blob/main/LICENSE`}
            target="_blank"
            rel="noreferrer"
          >
            License
          </a>
        </div>
      </SettingsSection>

      <SettingsSection title="Updates">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Updates</span>
            <span className="settings-row-description">
              This build has no automatic update checker. New versions are published as GitHub
              releases; your projects and local session data are preserved across upgrades.
            </span>
          </div>
          <a className="hl-link" href={`${REPO_URL}/releases`} target="_blank" rel="noreferrer">
            Releases
          </a>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
