export { exec, type ShellOptions, type ShellResult } from './exec.js';
export {
  buildShellInvocation,
  isLinux,
  isMac,
  isWindows,
  type ShellInvocation,
} from './platform.js';
export { truncate, truncatePair } from './truncate.js';
