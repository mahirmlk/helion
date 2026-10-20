import Editor, {
  DiffEditor,
  type Monaco,
  type OnChange,
  type OnMount,
  loader,
} from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { useCallback, useSyncExternalStore } from 'react';
import type { DiffTotals } from '../state/slices/editor.js';
import { subscribeToTheme } from '../state/theme.js';

export type MonacoEditorProps = {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  height?: string | number;
  original?: string;
  diffMode?: boolean;
  onDiffComputed?: ((totals: DiffTotals | null) => void) | undefined;
};

const MONACO_CDN = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.0/min/vs';

let configured = false;
function ensureMonacoConfigured(): void {
  if (configured) return;
  configured = true;
  loader.config({ paths: { vs: MONACO_CDN } });
}

type Palette = {
  bg: string;
  surfaceRaised: string;
  text: string;
  textSecondary: string;
  border: string;
  accent: string;
  accentSoft: string;
};

const LIGHT_PALETTE: Palette = {
  bg: '#ffffff',
  surfaceRaised: '#ffffff',
  text: '#16181d',
  textSecondary: '#5d6470',
  border: '#e6e8ec',
  accent: '#5b5ce2',
  accentSoft: '#eeefff',
};

const DARK_PALETTE: Palette = {
  bg: '#101114',
  surfaceRaised: '#1b1e23',
  text: '#f4f5f7',
  textSecondary: '#a6abb4',
  border: '#292d34',
  accent: '#7778ef',
  accentSoft: '#252648',
};

function defineHelionTheme(monaco: Monaco, dark: boolean): void {
  const prefix = dark ? 'helion-dark' : 'helion-light';
  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;

  monaco.editor.defineTheme(prefix, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: stripHash(palette.text) },
      { token: 'comment', foreground: stripHash(palette.textSecondary), fontStyle: 'italic' },
      { token: 'keyword', foreground: stripHash(palette.accent) },
      { token: 'string', foreground: stripHash(palette.accent) },
    ],
    colors: {
      'editor.background': palette.bg,
      'editorGutter.background': palette.surfaceRaised,
      'editor.foreground': palette.text,
      'editorLineNumber.foreground': palette.textSecondary,
      focusBorder: palette.accent,
      'editor.lineHighlightBackground': palette.accentSoft,
    },
  });
}

function stripHash(color: string): string {
  return color.replace(/^#/, '');
}

const subscribeToThemeStore = (onChange: () => void): (() => void) => subscribeToTheme(onChange);

const isDarkThemeSnapshot = (): boolean => document.documentElement.dataset.theme === 'dark';

export function MonacoEditor(props: MonacoEditorProps): React.ReactElement {
  ensureMonacoConfigured();
  const { value, language, onChange, readOnly = false, height = '100%' } = props;
  const dark = useSyncExternalStore(subscribeToThemeStore, isDarkThemeSnapshot);
  const themeName = dark ? 'helion-dark' : 'helion-light';

  const handleChange: OnChange = useCallback(
    (next) => {
      onChange?.(next ?? '');
    },
    [onChange],
  );

  const handleBeforeMount = useCallback((monaco: Monaco) => {
    defineHelionTheme(monaco, false);
    defineHelionTheme(monaco, true);
  }, []);

  const handleMount: OnMount = useCallback(
    (_editor: editor.IStandaloneCodeEditor, _monaco: Monaco) => {
      // Hook for future diagnostics wiring; currently a no-op.
    },
    [],
  );

  const handleDiffMount = useCallback(
    (diffEditor: editor.IStandaloneDiffEditor, _monaco: Monaco) => {
      const onDiffComputed = props.onDiffComputed;
      if (!onDiffComputed) return;
      const report = (): void => {
        const changes = diffEditor.getLineChanges() ?? [];
        let added = 0;
        let removed = 0;
        for (const change of changes) {
          removed +=
            change.originalEndLineNumber >= change.originalStartLineNumber
              ? change.originalEndLineNumber - change.originalStartLineNumber + 1
              : 0;
          added +=
            change.modifiedEndLineNumber >= change.modifiedStartLineNumber
              ? change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1
              : 0;
        }
        onDiffComputed({ added, removed });
      };
      report();
      diffEditor.onDidUpdateDiff(report);
    },
    [props.onDiffComputed],
  );

  const options = {
    readOnly,
    minimap: { enabled: false },
    fontSize: 13,
    fontFamily: 'var(--font-mono, ui-monospace, monospace)',
    wordWrap: 'on' as const,
    scrollBeyondLastLine: false,
    renderWhitespace: 'selection' as const,
    smoothScrolling: true,
    tabSize: 2,
    ...(props.diffMode ? { renderSideBySide: true } : {}),
  };

  return (
    <div
      style={{
        height: typeof height === 'number' ? `${height}px` : height,
        width: '100%',
        position: 'relative',
      }}
    >
      {props.diffMode ? (
        <DiffEditor
          height="100%"
          language={language}
          original={props.original ?? ''}
          modified={value}
          theme={themeName}
          beforeMount={handleBeforeMount}
          onMount={handleDiffMount}
          options={options}
        />
      ) : (
        <Editor
          height="100%"
          language={language}
          value={value}
          onChange={handleChange}
          onMount={handleMount}
          beforeMount={handleBeforeMount}
          theme={themeName}
          options={options}
          loading={<div className="editor-loading">{'loading editor\u2026'}</div>}
        />
      )}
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
