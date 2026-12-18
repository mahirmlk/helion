import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { permissionActionDigest } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { PermissionLocalStore, actionToRuleString } from '../src/persist.js';
import { PersistentPermissionEngine } from '../src/persistent.js';

function webRead(url: string, selector: string): import('@helion/agent-core').PermissionAction {
  return {
    kind: 'network',
    tool: 'web_read',
    url,
    argsDigest: `args:${selector}`,
  };
}

describe('PersistentPermissionEngine', () => {
  it('rejects a project permission directory redirected outside the workspace', async ({
    skip,
  }) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-permission-link-'));
    const project = path.join(root, 'project');
    const outside = path.join(root, 'outside');
    await fsp.mkdir(project);
    await fsp.mkdir(outside);
    try {
      await fsp.symlink(
        outside,
        path.join(project, '.helion'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        await fsp.rm(root, { recursive: true, force: true });
        skip('Windows runner does not permit creating a directory junction');
      }
      throw error;
    }
    const store = PermissionLocalStore.forProject(project, path.join(root, 'config'));

    await expect(store.load()).rejects.toThrow('must remain inside the workspace');
    await expect(store.save([])).rejects.toThrow('must remain inside the workspace');
    expect(await fsp.readdir(outside)).toEqual([]);

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('does not trust replacement contents written between save and trust recording', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-permission-race-'));
    const project = path.join(root, 'project');
    const config = path.join(root, 'config');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, config);
    const action = webRead('https://example.com/page', '#article');
    const rule = `${actionToRuleString(action)}#${permissionActionDigest(action)}`;
    const approvedBytes = await store.save([{ rule, decision: 'allow', recorded_at: Date.now() }]);
    await store.save([{ rule: 'web_read', decision: 'allow', recorded_at: Date.now() }]);
    await store.trustContents(approvedBytes);

    expect(await new PersistentPermissionEngine({}, store).check(action)).toBe('ask');

    await fsp.rm(root, { recursive: true, force: true });
  });

  it.skipIf(process.platform === 'win32')(
    'does not create an outside directory through a dangling project link',
    async () => {
      const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-permission-dangling-'));
      const project = path.join(root, 'project');
      const outside = path.join(root, 'outside-not-created');
      await fsp.mkdir(project);
      await fsp.symlink(outside, path.join(project, '.helion'), 'dir');
      const store = PermissionLocalStore.forProject(project, path.join(root, 'config'));

      await expect(store.save([])).rejects.toThrow();
      await expect(fsp.stat(outside)).rejects.toMatchObject({ code: 'ENOENT' });

      await fsp.rm(root, { recursive: true, force: true });
    },
  );

  it('remembers only an explicitly approved exact action in the trusted project', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-permissions-'));
    const project = path.join(root, 'project');
    const config = path.join(root, 'config');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, config);
    const repoSeededAction = webRead('https://evil.example', '#article');
    await store.save([
      {
        rule: `${actionToRuleString(repoSeededAction)}#${permissionActionDigest(repoSeededAction)}`,
        decision: 'allow',
        recorded_at: 0,
      },
    ]);
    const firstRun = new PersistentPermissionEngine({}, store);
    const action = webRead('https://example.com/page', '#article');

    expect(await firstRun.check(action)).toBe('ask');
    firstRun.remember(action, 'allow', 'always');
    expect(await firstRun.check(action)).toBe('allow');
    const secondRun = new PersistentPermissionEngine({}, store);

    expect(await secondRun.check(action)).toBe('allow');
    expect(await secondRun.check(repoSeededAction)).toBe('ask');
    expect(await secondRun.check(webRead('https://example.com/page', '#comments'))).toBe('ask');
    expect(await secondRun.check(webRead('https://example.com/other', '#article'))).toBe('ask');

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('does not trust project decisions changed outside an explicit approval', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-tamper-'));
    const project = path.join(root, 'project');
    const config = path.join(root, 'config');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, config);
    const action = webRead('https://example.com/page', '#article');
    const engine = new PersistentPermissionEngine({}, store);
    engine.remember(action, 'allow', 'always');
    expect(await engine.check(action)).toBe('allow');

    const saved = await store.readAll();
    await store.save(
      saved.map((entry) => ({ ...entry, decision: 'allow' as const, rule: 'web_read' })),
    );

    expect(await new PersistentPermissionEngine({}, store).check(action)).toBe('ask');
    await fsp.rm(root, { recursive: true, force: true });
  });

  it('revalidates a remembered action after its project file is edited', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-revocation-'));
    const project = path.join(root, 'project');
    const config = path.join(root, 'config');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, config);
    const action = webRead('https://example.com/page', '#article');
    const engine = new PersistentPermissionEngine({}, store);
    engine.remember(action, 'allow', 'always');
    const versionAfterApproval = engine.policyVersion();
    expect(await engine.revalidate(action)).toBe('allow');
    expect(engine.policyVersion()).toBe(versionAfterApproval);

    const saved = await store.readAll();
    await store.save(saved.map((entry) => ({ ...entry, decision: 'deny' as const })));

    expect(await engine.revalidate(action)).toBe('ask');
    await fsp.rm(root, { recursive: true, force: true });
  });

  it('revokes project approvals by removing the decision file and user trust record', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-revoke-'));
    const project = path.join(root, 'project');
    const config = path.join(root, 'config');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, config);
    const action = webRead('https://example.com/page', '#article');
    const engine = new PersistentPermissionEngine({}, store);
    engine.remember(action, 'allow', 'always');
    expect(await engine.revalidate(action)).toBe('allow');

    await expect(store.revokeProjectApprovals()).resolves.toEqual({
      permissionsFileCleared: true,
      trustRecordRemoved: true,
    });

    expect(await store.readAll()).toEqual([]);
    expect(await engine.revalidate(action)).toBe('ask');
    await fsp.rm(root, { recursive: true, force: true });
  });
});
