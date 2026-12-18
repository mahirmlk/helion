import path from 'node:path';
import { PermissionLocalStore } from '@helion/permissions';
import { defaultConfigDir } from '../lib/paths.js';

export type RevokeProjectPermissionsOptions = {
  cwd?: string;
  configDir?: string;
};

export async function revokeProjectPermissions(
  opts: RevokeProjectPermissionsOptions = {},
): Promise<{ permissionsFileCleared: boolean; trustRecordRemoved: boolean }> {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const store = PermissionLocalStore.forProject(cwd, opts.configDir ?? defaultConfigDir());
  const result = await store.revokeProjectApprovals();
  if (result.permissionsFileCleared || result.trustRecordRemoved) {
    process.stdout.write(
      `Revoked persistent permissions for ${cwd}. Session approvals remain active until this chat ends.\n`,
    );
  } else {
    process.stdout.write(`No persistent project permissions were found for ${cwd}.\n`);
  }
  return result;
}
