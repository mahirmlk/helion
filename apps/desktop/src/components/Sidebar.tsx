import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useEffect, useState } from 'react';
import { type SessionMetadata, listSessions } from '../state/ipc.js';
import { useAppStore } from '../state/store.js';

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export function Sidebar(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const error = useAppStore((s) => s.error);
  const projects = useAppStore((s) => s.projects);
  const startSession = useAppStore((s) => s.startSession);
  const [sessions, setSessions] = useState<SessionMetadata[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);

  useEffect(() => {
    if (!cwd) {
      setSessions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const list = await listSessions(cwd);
        if (!cancelled) {
          setSessions(list);
          setSessionsError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSessionsError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  async function pickFolder(): Promise<void> {
    if (pickerBusy) return;
    setPickerBusy(true);
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: 'Select a project folder',
      });
      if (typeof selected === 'string' && selected.length > 0) {
        await startSession(selected);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      useAppStore.setState({ error: message });
    } finally {
      setPickerBusy(false);
    }
  }

  return (
    <div
      style={{
        width: 240,
        background: '#0b0d12',
        color: '#e5e7eb',
        borderRight: '1px solid #374151',
        display: 'flex',
        flexDirection: 'column',
        fontSize: 12,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid #374151',
          fontWeight: 600,
          color: '#9ca3af',
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          fontSize: 11,
        }}
      >
        Workspace
      </div>
      <div style={{ padding: 8, borderBottom: '1px solid #374151' }}>
        <button
          type="button"
          onClick={() => void pickFolder()}
          disabled={pickerBusy}
          style={{
            width: '100%',
            padding: '8px 10px',
            background: '#3b82f6',
            color: '#0b0d12',
            border: 'none',
            borderRadius: 4,
            fontWeight: 600,
            cursor: pickerBusy ? 'wait' : 'pointer',
            fontSize: 12,
          }}
        >
          {pickerBusy ? 'Selecting\u2026' : '+ Open project folder'}
        </button>
        {cwd ? (
          <div
            style={{
              marginTop: 6,
              fontFamily: 'ui-monospace, monospace',
              fontSize: 11,
              color: '#9ca3af',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={cwd}
          >
            cwd: {cwd}
          </div>
        ) : null}
      </div>
      <SectionHeader>Recent projects</SectionHeader>
      <div style={{ flex: '0 0 auto', maxHeight: 140, overflow: 'auto' }}>
        {projects.length === 0 ? (
          <div style={{ color: '#6b7280', padding: '4px 8px', fontSize: 11, fontStyle: 'italic' }}>
            (none yet)
          </div>
        ) : (
          projects.map((p) => (
            <button
              key={p.path}
              type="button"
              onClick={() => void startSession(p.path)}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                padding: '4px 8px',
                background: p.path === cwd ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
                border: 'none',
                color: p.path === cwd ? '#3b82f6' : '#e5e7eb',
                cursor: 'pointer',
                fontFamily: 'ui-monospace, monospace',
                fontSize: 12,
              }}
              title={p.path}
            >
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.name}
              </div>
              <div style={{ fontSize: 10, color: '#6b7280' }}>
                {p.sessionCount} session{p.sessionCount === 1 ? '' : 's'}
              </div>
            </button>
          ))
        )}
      </div>
      <SectionHeader>Sessions</SectionHeader>
      <div style={{ flex: 1, overflow: 'auto', paddingBottom: 8 }}>
        {sessionsError ? (
          <div style={{ color: '#ef4444', padding: '4px 8px', fontSize: 11 }}>{sessionsError}</div>
        ) : null}
        {!cwd ? (
          <div style={{ color: '#6b7280', padding: '4px 8px', fontSize: 11, fontStyle: 'italic' }}>
            Open a project to see sessions.
          </div>
        ) : sessions.length === 0 ? (
          <div style={{ color: '#6b7280', padding: '4px 8px', fontSize: 11, fontStyle: 'italic' }}>
            (no sessions yet)
          </div>
        ) : (
          sessions.map((s) => (
            <div
              key={s.id}
              style={{
                padding: '6px 8px',
                borderBottom: '1px solid #11131a',
                color: '#cbd5e1',
                fontSize: 11,
                fontFamily: 'ui-monospace, monospace',
              }}
              title={`model: ${s.model}\ncwd: ${s.cwd}\ncreated: ${new Date(s.createdAt).toISOString()}`}
            >
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.title || basename(s.id)}
              </div>
              <div style={{ fontSize: 10, color: '#6b7280' }}>
                {new Date(s.updatedAt).toLocaleString()} {'\u00b7'} {s.model}
              </div>
            </div>
          ))
        )}
      </div>
      {error ? (
        <div
          style={{
            padding: 6,
            borderTop: '1px solid #374151',
            background: 'rgba(239, 68, 68, 0.1)',
            color: '#fca5a5',
            fontSize: 11,
          }}
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

function SectionHeader({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div
      style={{
        padding: '8px 12px 4px 12px',
        color: '#6b7280',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        fontSize: 10,
        borderTop: '1px solid #11131a',
      }}
    >
      {children}
    </div>
  );
}
