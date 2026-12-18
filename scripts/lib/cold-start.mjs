import { parsePositiveSafeInteger } from './numeric-args.mjs';

export function parseRunCount(value) {
  return parsePositiveSafeInteger(value, '--runs');
}

export function requireSuccessfulExit(command, result) {
  if (result.error) {
    throw new Error(`spawn failed for "${command}": ${result.error.message}`);
  }
  if (result.status !== 0) {
    const outcome = result.signal
      ? `terminated by signal ${result.signal}`
      : `exited with status ${String(result.status)}`;
    throw new Error(`command "${command}" ${outcome}`);
  }
}
