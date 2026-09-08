import { useAppStore } from '../../state/store.js';

export function openCodeFile(relativePath: string): void {
  const store = useAppStore.getState();
  store.openTab(relativePath);
  store.setOpenFile({
    path: relativePath,
    content: '',
    dirty: false,
    loadedAt: Date.now(),
  });
  store.navigate({ name: 'files' });
}
