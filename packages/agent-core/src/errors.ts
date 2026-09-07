/**
 * Shared error helpers. Prefer `messageOf(err)` over repeating
 * `err instanceof Error ? err.message : String(err)` at every catch site.
 *
 * Error-code inventory (codes are advisory strings, not an enum — new tools
 * and transports add their own; keep this list in sync when you add one):
 *
 * - `ToolResult` errors (`types.ts#errorResult`): free-form `code`, e.g.
 *   `'E_TOOL_TIMEOUT'`, `'E_SCHEMA'`. Rendered as `"<message> (<code>)"`.
 * - Daemon JSON-lines protocol (`@helion/daemon` `protocol.ts`): transport
 *   codes `'bad_request'` (malformed line / params) and `'unauthorized'`
 *   (token mismatch). Method handlers may add method-specific codes.
 * - `ProviderError` (`provider.ts`): provider SDK status passthrough
 *   (`'429'`, `'529'`, …); see `isRetryableProviderStatus`.
 * - Node `ErrnoException` codes (`'ENOENT'`, `'EPERM'`, …) surface from the
 *   fs/shell layers unwrapped — match on `.code`, not the message.
 */
export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
