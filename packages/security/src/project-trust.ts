import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

export async function projectConfigTrustFingerprint(
  workspace: string,
  content: string | Uint8Array,
): Promise<string> {
  const canonicalWorkspace = await fsp.realpath(path.resolve(workspace));
  return createHash('sha256')
    .update(canonicalWorkspace, 'utf8')
    .update(Buffer.from([0]))
    .update(content)
    .digest('hex');
}
