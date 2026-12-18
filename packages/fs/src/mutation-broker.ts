import { spawn } from 'node:child_process';
import type { FileFingerprint } from './grounding.js';
import { FileVersionConflictError } from './version-conflict.js';

const MAX_RESPONSE_BYTES = 64 * 1024;
const BROKER_TIMEOUT_MS = 60_000;

type MutationRequest = {
  root: string;
  path: string;
  operation: 'write' | 'remove';
  expected: FileFingerprint | null;
  content: string;
};

type MutationResponse = {
  committed: boolean;
  conflict: boolean;
  error: string | null;
};

export async function runMutationBroker(
  executable: string,
  request: MutationRequest,
): Promise<void> {
  const content = Buffer.from(request.content, 'utf8');
  const header = Buffer.from(
    JSON.stringify({
      root: request.root,
      path: request.path,
      operation: request.operation,
      expected: request.expected,
      contentBytes: content.byteLength,
    }),
    'utf8',
  );
  if (header.byteLength === 0 || header.byteLength > MAX_RESPONSE_BYTES) {
    throw new Error('native mutation request header exceeds the protocol limit');
  }
  const frame = Buffer.allocUnsafe(4 + header.byteLength);
  frame.writeUInt32LE(header.byteLength, 0);
  header.copy(frame, 4);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, ['--mutate-stdio'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    };
    const timeout = setTimeout(() => {
      child.kill();
      finish(new Error('native mutation broker timed out'));
    }, BROKER_TIMEOUT_MS);
    timeout.unref();

    child.once('error', (error) =>
      finish(new Error(`native mutation broker could not start: ${error.message}`)),
    );
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_RESPONSE_BYTES) {
        child.kill();
        finish(new Error('native mutation broker response exceeds the protocol limit'));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes <= MAX_RESPONSE_BYTES) stderr.push(chunk);
    });
    child.once('close', (code) => {
      if (settled) return;
      const output = Buffer.concat(stdout);
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString('utf8').trim();
        finish(new Error(detail || `native mutation broker exited with code ${String(code)}`));
        return;
      }
      if (output.byteLength < 4) {
        finish(new Error('native mutation broker returned an incomplete response'));
        return;
      }
      const responseBytes = output.readUInt32LE(0);
      if (responseBytes !== output.byteLength - 4) {
        finish(new Error('native mutation broker returned a malformed response frame'));
        return;
      }
      let response: unknown;
      try {
        response = JSON.parse(output.subarray(4).toString('utf8')) as unknown;
      } catch {
        finish(new Error('native mutation broker returned invalid JSON'));
        return;
      }
      if (!isMutationResponse(response)) {
        finish(new Error('native mutation broker response has an invalid shape'));
      } else if (response.committed && !response.conflict && response.error === null) {
        finish();
      } else if (response.conflict) {
        finish(new FileVersionConflictError(request.path));
      } else {
        finish(new Error(response.error ?? 'native mutation broker refused the operation'));
      }
    });
    child.stdin.once('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EPIPE') {
        finish(new Error(`native mutation broker request failed: ${error.message}`));
      }
    });
    child.stdin.write(frame);
    child.stdin.end(content);
  });
}

function isMutationResponse(value: unknown): value is MutationResponse {
  if (typeof value !== 'object' || value === null) return false;
  if (!('committed' in value) || !('conflict' in value) || !('error' in value)) return false;
  return (
    typeof value.committed === 'boolean' &&
    typeof value.conflict === 'boolean' &&
    (typeof value.error === 'string' || value.error === null)
  );
}
