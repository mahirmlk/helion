export type { Policy, PolicyDecision, PolicyRule, SandboxBackend } from './policy.js';

export {
  escapeTests,
  escapeTestCategories,
  type EscapeTest,
  type EscapeTestCategory,
} from './escape-tests.js';

export {
  assertAllowedUrl,
  guardedFetch,
  isBlockedHost,
  validateUrl,
  type FetchLike,
  type GuardedFetchOptions,
} from './ssrf.js';

export { isSensitivePath, SENSITIVE_FILE_PATTERNS } from './sensitive.js';
export { redactSecrets, type RedactionKind, type RedactionResult } from './redact.js';
