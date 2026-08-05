export function isWindows(): boolean {
  return process.platform === 'win32';
}

export function isMac(): boolean {
  return process.platform === 'darwin';
}

export function isLinux(): boolean {
  return process.platform === 'linux';
}

export type ShellInvocation = {
  command: string;
  args: string[];
};

export function buildShellInvocation(rawCommand: string): ShellInvocation {
  if (isWindows()) {
    return {
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', rawCommand],
    };
  }
  return {
    command: '/bin/sh',
    args: ['-c', rawCommand],
  };
}
