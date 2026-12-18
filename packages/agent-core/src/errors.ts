/**
 * Shared error helpers. Prefer `messageOf(err)` over repeating
 * `err instanceof Error ? err.message : String(err)` at every catch site.
 *
 * Shared tool-result codes (codes remain strings at the boundary so external
 * tools can add their own; keep this inventory in sync when adding a code):
 *
 * - `E_INVALID_ARGUMENTS`, `E_SCHEMA`: tool input validation.
 * - `E_POLICY_LOAD`, `E_POLICY_DENIED`, `E_PERMISSION_REVOKED`: policy or
 *   effect-boundary authorization refusal.
 * - `E_STALE_GROUNDING`, `E_FILE_MUTATION`, `E_RULES_UPDATE`: filesystem and
 *   project-rules operations.
 * - `E_SANDBOX_SETUP`, `E_TOOL_TIMEOUT`, `E_TOOL_ABORTED`, `E_TOOL_EXEC`:
 *   shell setup and execution failures.
 * - `E_MCP_TOOL`: a server returned an MCP tool error.
 * - `E_NETWORK_FETCH`: a network read failed (HTTP status or transport).
 * - `E_HOOK_VETOED`: a pre-tool/pre-edit hook vetoed the call.
 * - Daemon JSON-lines protocol (`@helion/daemon` `protocol.ts`): transport
 *   codes `'bad_request'` (malformed line / params) and `'unauthorized'`
 *   (token mismatch). Method handlers may add method-specific codes.
 * - `ProviderError` (`provider.ts`): provider SDK status passthrough
 *   (`'429'`, `'529'`, …); see `isRetryableProviderStatus`.
 * - Node `ErrnoException` codes (`'ENOENT'`, `'EPERM'`, …) surface from the
 *   fs/shell layers unwrapped — match on `.code`, not the message.
 *
 * Tool-result codes are rendered as `"<message> (<code>)"` and copied to the
 * shared `tool_result.error_code` field when present.
 */
export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function errorCodeOf(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined;
  const code = err.code;
  return typeof code === 'string' && /^E_[A-Z0-9_]{1,60}$/.test(code) ? code : undefined;
}
