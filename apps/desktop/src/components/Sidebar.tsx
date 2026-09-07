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
        if (!cancelled) setSessionsError(err instanceof Error ? err.message : String(err));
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
      if (typeof selected === 'string' && selected.length > 0) await startSession(selected);
    } catch (err) {
      useAppStore.setState({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setPickerBusy(false);
    }
  }

  return (
    <aside
      className="sidebar"
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        fontSize: 12,
        overflow: 'hidden',
      }}
    >
      <div style={{ padding: '14px 14px 12px', borderBottom: '1px solid var(--border-subtle)' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            color: 'var(--text-primary)',
            fontWeight: 700,
            letterSpacing: '0.02em',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: 'var(--accent-blue)',
              boxShadow: '0 0 14px rgb(96 165 250 / 65%)',
            }}
          />
          Workspace
        </div>
        <div style={{ marginTop: 4, color: 'var(--text-tertiary)', fontSize: 11 }}>
          Projects and sessions
        </div>
      </div>
      <div style={{ padding: 12, borderBottom: '1px solid var(--border-subtle)' }}>
        <button
          type="button"
          onClick={() => void pickFolder()}
          disabled={pickerBusy}
          className="primary-button"
          style={{ width: '100%', padding: '9px 11px', fontSize: 12 }}
        >
          {pickerBusy ? 'Selecting…' : '+ Open project folder'}
        </button>
        {cwd ? (
          <div
            title={cwd}
            style={{
              marginTop: 8,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'var(--text-tertiary)',
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
            }}
          >
            {cwd}
          </div>
        ) : null}
      </div>
      <SectionHeader>Recent projects</SectionHeader>
      <div style={{ flex: '0 0 auto', maxHeight: 150, overflow: 'auto', padding: '0 8px' }}>
        {projects.length === 0 ? (
          <div
            style={{
              color: 'var(--text-tertiary)',
              padding: '4px 6px 10px',
              fontSize: 11,
              fontStyle: 'italic',
            }}
          >
            No projects yet
          </div>
        ) : (
          projects.map((p) => (
            <button
              key={p.path}
              type="button"
              onClick={() => void startSession(p.path)}
              className={`sidebar-project ${p.path === cwd ? 'sidebar-project-active' : ''}`}
              style={{
                display: 'block',
                width: '100%',
                marginBottom: 3,
                padding: '7px 8px',
                textAlign: 'left',
                background: 'transparent',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                cursor: 'pointer',
              }}
              title={p.path}
            >
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.name}
              </div>
              <div style={{ marginTop: 2, color: 'var(--text-tertiary)', fontSize: 10 }}>
                {p.sessionCount} session{p.sessionCount === 1 ? '' : 's'}
              </div>
            </button>
          ))
        )}
      </div>
      <SectionHeader>Sessions</SectionHeader>
      <div style={{ flex: 1, overflow: 'auto', padding: '0 8px 10px' }}>
        {sessionsError ? (
          <div style={{ color: 'var(--accent-rose)', padding: '6px', fontSize: 11 }}>
            {sessionsError}
          </div>
        ) : null}
        {!cwd ? (
          <div
            style={{
              color: 'var(--text-tertiary)',
              padding: '6px',
              fontSize: 11,
              fontStyle: 'italic',
            }}
          >
            Open a project to see sessions.
          </div>
        ) : sessions.length === 0 ? (
          <div
            style={{
              color: 'var(--text-tertiary)',
              padding: '6px',
              fontSize: 11,
              fontStyle: 'italic',
            }}
          >
            No sessions yet
          </div>
        ) : (
          sessions.map((s) => (
            <div
              key={s.id}
              style={{
                padding: '8px 6px',
                borderBottom: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
              }}
              title={`model: ${s.model}\ncwd: ${s.cwd}\ncreated: ${new Date(s.createdAt).toISOString()}`}
            >
              <div
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: 'var(--text-primary)',
                }}
              >
                {s.title || basename(s.id)}
              </div>
              <div
                style={{
                  marginTop: 3,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: 'var(--text-tertiary)',
                  fontSize: 10,
                }}
              >
                {new Date(s.updatedAt).toLocaleString()} · {s.model}
              </div>
            </div>
          ))
        )}
      </div>
      {error ? (
        <div
          role="alert"
          style={{
            padding: 10,
            borderTop: '1px solid var(--border-subtle)',
            background: 'rgb(251 113 133 / 9%)',
            color: '#fda4af',
            fontSize: 11,
          }}
        >
          {error}
        </div>
      ) : null}
    </aside>
  );
}

function SectionHeader({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="sidebar-section">{children}</div>;
}
