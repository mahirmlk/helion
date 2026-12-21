import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../store.js';

beforeEach(() => {
  useAppStore.setState({ artifacts: [], id: null, changeRecords: [] });
});

describe('artifacts slice', () => {
  it('keeps a dismissal across refreshes until the next confirmed write, scoped to the session', () => {
    const { syncFileArtifacts, removeArtifact } = useAppStore.getState();
    const first = { path: 'output.ts', toolName: 'write_file', toolCallId: 'one' };
    useAppStore.setState({ id: 'first', changeRecords: [first] });
    syncFileArtifacts([first.path], 'first', 100);
    removeArtifact('file:first:output.ts');
    syncFileArtifacts([first.path], 'first', 200);
    expect(useAppStore.getState().artifacts).toEqual([]);
    syncFileArtifacts([first.path], 'second', 300);
    expect(useAppStore.getState().artifacts.map((item) => item.sessionId)).toEqual(['second']);
    useAppStore.setState({ changeRecords: [first, { ...first, toolCallId: 'two' }] });
    syncFileArtifacts([first.path], 'first', 400);
    expect(useAppStore.getState().artifacts.map((item) => item.sessionId)).toEqual([
      'first',
      'second',
    ]);
  });
  it('addArtifact prepends and removeArtifact filters', () => {
    const { addArtifact, removeArtifact } = useAppStore.getState();
    addArtifact({ id: 'a1', kind: 'file', title: 'one.ts', path: 'one.ts', createdAt: 1 });
    addArtifact({ id: 'a2', kind: 'file', title: 'two.ts', path: 'two.ts', createdAt: 2 });
    expect(useAppStore.getState().artifacts.map((a) => a.id)).toEqual(['a2', 'a1']);
    removeArtifact('a2');
    expect(useAppStore.getState().artifacts.map((a) => a.id)).toEqual(['a1']);
  });

  it('syncFileArtifacts derives file artifacts from changed paths', () => {
    const { syncFileArtifacts } = useAppStore.getState();
    syncFileArtifacts(['src/auth.ts', 'docs\\readme.md'], 's1', 1000);
    const artifacts = useAppStore.getState().artifacts;
    expect(artifacts).toHaveLength(2);
    expect(artifacts).toContainEqual({
      id: 'file:s1:src/auth.ts',
      kind: 'file',
      title: 'auth.ts',
      path: 'src/auth.ts',
      sessionId: 's1',
      createdAt: 1000,
    });
    expect(artifacts.some((a) => a.id === 'file:s1:docs\\readme.md')).toBe(true);
    expect(artifacts.find((a) => a.title === 'readme.md')?.title).toBe('readme.md');
  });

  it('syncFileArtifacts is idempotent and keeps existing entries', () => {
    const { syncFileArtifacts } = useAppStore.getState();
    syncFileArtifacts(['src/auth.ts'], 's1', 1000);
    syncFileArtifacts(['src/auth.ts', 'src/new.ts'], 's1', 2000);
    const artifacts = useAppStore.getState().artifacts;
    expect(artifacts).toHaveLength(2);
    expect(artifacts.find((a) => a.id === 'file:s1:src/auth.ts')?.createdAt).toBe(1000);
  });

  it('syncFileArtifacts namespaces ids per session and handles a null session', () => {
    const { syncFileArtifacts } = useAppStore.getState();
    syncFileArtifacts(['a.ts'], 's1', 1);
    syncFileArtifacts(['a.ts'], null, 2);
    const ids = useAppStore.getState().artifacts.map((a) => a.id);
    expect(ids).toContain('file:s1:a.ts');
    expect(ids).toContain('file:local:a.ts');
    const local = useAppStore.getState().artifacts.find((a) => a.id === 'file:local:a.ts');
    expect(local?.sessionId).toBeUndefined();
  });
});
