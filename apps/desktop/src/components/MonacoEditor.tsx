import Editor, {
  DiffEditor,
  type OnChange,
  type OnMount,
  loader,
  type Monaco,
} from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { useCallback, useState } from 'react';

export type MonacoEditorProps = {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  height?: string | number;
  original?: string;
  diffMode?: boolean;
};

const MONACO_CDN = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.0/min/vs';

let configured = false;
function ensureMonacoConfigured(): void {
  if (configured) return;
  configured = true;
  loader.config({ paths: { vs: MONACO_CDN } });
}

export function MonacoEditor(props: MonacoEditorProps): React.ReactElement {
  ensureMonacoConfigured();
  const { value, language, onChange, readOnly = false, height = '100%' } = props;
  const [error] = useState<string | null>(null);

  const handleChange: OnChange = useCallback(
    (next) => {
      onChange?.(next ?? '');
    },
    [onChange],
  );

  const handleMount: OnMount = useCallback(
    (_editor: editor.IStandaloneCodeEditor, _monaco: Monaco) => {
      // Hook for future diagnostics wiring; currently a no-op.
    },
    [],
  );

  if (props.diffMode) {
    return (
      <div style={{ height: typeof height === 'number' ? `${height}px` : height, width: '100%' }}>
        <DiffEditor
          height="100%"
          language={language}
          original={props.original ?? ''}
          modified={value}
          theme="vs-dark"
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            renderSideBySide: true,
            scrollBeyondLastLine: false,
          }}
        />
        {error ? (
          <div
            style={{
              position: 'absolute',
              bottom: 8,
              left: 8,
              color: '#ef4444',
              fontSize: 11,
              background: 'rgba(0,0,0,0.6)',
              padding: '4px 6px',
              borderRadius: 3,
            }}
          >
            {error}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      style={{
        height: typeof height === 'number' ? `${height}px` : height,
        width: '100%',
        position: 'relative',
      }}
    >
      <Editor
        height="100%"
        language={language}
        value={value}
        onChange={handleChange}
        onMount={handleMount}
        theme="vs-dark"
        options={{
          readOnly,
          minimap: { enabled: false },
          fontSize: 13,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          wordWrap: 'on',
          scrollBeyondLastLine: false,
          renderWhitespace: 'selection',
          smoothScrolling: true,
          tabSize: 2,
        }}
        loading={<div style={{ color: '#9ca3af', padding: 8 }}>{'loading editor\u2026'}</div>}
      />
    </div>
  );
}

export function languageForPath(path: string): string {
  if (path.endsWith('.ts') || path.endsWith('.tsx')) return 'typescript';
  if (
    path.endsWith('.js') ||
    path.endsWith('.jsx') ||
    path.endsWith('.mjs') ||
    path.endsWith('.cjs')
  ) {
    return 'javascript';
  }
  if (path.endsWith('.json')) return 'json';
  if (path.endsWith('.md') || path.endsWith('.mdx')) return 'markdown';
  if (path.endsWith('.py')) return 'python';
  if (path.endsWith('.rs')) return 'rust';
  if (path.endsWith('.go')) return 'go';
  if (path.endsWith('.css')) return 'css';
  if (path.endsWith('.html') || path.endsWith('.htm')) return 'html';
  if (path.endsWith('.yml') || path.endsWith('.yaml')) return 'yaml';
  if (path.endsWith('.toml')) return 'ini';
  if (path.endsWith('.sh') || path.endsWith('.bash')) return 'shell';
  return 'plaintext';
}
