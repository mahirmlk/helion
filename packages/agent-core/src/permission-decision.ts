// Runtime-validated permission decisions.
//
// The decision vocabulary is small and closed, but the values that reach it
// come from trust boundaries the type system cannot see: an IPC frame from the
// Desktop host, a JSON line on stdin, a value typed into a prompt, a plugin.
//
// The previous code granted execution to anything that was not literally
// `'deny'`, so a malformed or unexpected value (`'ALLOW'`, `'yes'`, `''`,
// `undefined`) silently became permission to run the tool. These helpers make
// the rule explicit: only the three enumerated allow answers grant; every
// other value denies.

import type { PermissionAnswer, PermissionScope } from './types.js';

const ALLOW_ANSWERS: ReadonlySet<string> = new Set(['allow', 'allow_session', 'allow_always']);

/** The answers that grant execution. Everything else denies. */
export function isAllowAnswer(value: unknown): value is PermissionAnswer {
  return typeof value === 'string' && ALLOW_ANSWERS.has(value);
}

/**
 * Coerce an answer that crossed a trust boundary into the closed vocabulary.
 * Unrecognized values become `'deny'`.
 */
export function normalizePermissionAnswer(value: unknown): PermissionAnswer {
  switch (value) {
    case 'allow':
    case 'deny':
    case 'allow_session':
    case 'allow_always':
    case 'deny_always':
      return value;
    default:
      return 'deny';
  }
}

/**
 * The persistence scope implied by an answer, or `undefined` when the answer
 * grants only this single call.
 */
export function scopeForAnswer(answer: PermissionAnswer): PermissionScope | undefined {
  switch (answer) {
    case 'allow_session':
      return 'session';
    case 'allow_always':
    case 'deny_always':
      return 'always';
    default:
      return undefined;
  }
}
